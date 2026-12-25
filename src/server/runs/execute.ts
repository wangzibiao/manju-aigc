import { and, eq } from "drizzle-orm";

import { chatCompletion, optionalScene, parseJsonLoose } from "@/server/ai";
import { createBillingUsageTracker, runWithBillingUsage } from "@/server/billing-usage";
import { db } from "@/server/db";
import { aiTasks, runSteps, runs, skillVersions } from "@/server/db/schema";
import type { DictionarySnapshot } from "@/server/dictionaries/store";
import { listImageConfigs } from "@/server/image";
import { PlatformError } from "@/server/platform-error";
import { conditionMatched, parseDagManifest } from "@/server/scenarios/dag";
import { requireBuiltinProcessor } from "@/server/skills/processors";
import { renderTemplate, type TemplateContext } from "@/server/skills/template";
import type { SkillVersionRow } from "@/server/skills/versioning";
import { validateJsonSchema } from "@/server/skills/validate";
import { enqueueTask, submitTaskNow } from "@/server/tasks";
import { listVideoConfigs } from "@/server/video";

import { advanceRun } from "./advance";
import { chargeStep, refundStep, settleStep } from "./billing";
import { getRunSummary, type RunRow, type RunSummary, type RunStepRow } from "./create";
import { resolveStepInputs } from "./inputs";
import { maybeContinueLoop } from "./loop";

type JsonObject = Record<string, unknown>;

export type AtomicCallModelInput = {
  systemPrompt: string;
  userPrompt: string;
  version: SkillVersionRow;
  userId?: number;
  runId?: number;
  stepId?: number;
  stepKey?: string;
};

export type AtomicCallModel = (input: AtomicCallModelInput) => Promise<string>;

export type AsyncEnqueueInput = {
  userId: number;
  runId: number;
  stepId: number;
  type: "image" | "video";
  prompt: string;
  options: JsonObject;
  referenceUrls: string[];
  attempt: number;
};

export type AsyncEnqueue = (input: AsyncEnqueueInput) => Promise<{ id: number }>;

export type ExecuteAtomicOptions = {
  stepKey?: string;
  callModel?: AtomicCallModel;
  enqueueAsync?: AsyncEnqueue;
};

function asObject(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

function sceneOf(version: SkillVersionRow): string {
  const bindings = asObject(version.capabilityBindings);
  for (const value of Object.values(bindings)) {
    const scene = asObject(value).scene;
    if (typeof scene === "string" && scene.trim()) return scene.trim();
  }
  const scene = asObject(version.pricingPolicy).scene;
  return typeof scene === "string" && scene.trim() ? scene.trim() : "copy_generate";
}

function temperatureOf(version: SkillVersionRow): number {
  const value = Number(asObject(version.pricingPolicy).temperature);
  return Number.isFinite(value) ? Math.min(1.5, Math.max(0, value)) : 0.4;
}

export type AsyncBinding = {
  type: "image" | "video";
  options: JsonObject;
  referenceUrls: string[];
};

/** capability_bindings 中出现 image.generate / video.generate 即视为异步能力。 */
export function asyncBindingOf(version: SkillVersionRow): AsyncBinding | null {
  for (const value of Object.values(asObject(version.capabilityBindings))) {
    const binding = asObject(value);
    const capability = String(binding.capability ?? "");
    if (capability !== "image.generate" && capability !== "video.generate") continue;
    const referenceUrls = Array.isArray(binding.referenceUrls)
      ? binding.referenceUrls.filter((item): item is string => typeof item === "string")
      : [];
    return {
      type: capability === "image.generate" ? "image" : "video",
      options: asObject(binding.options),
      referenceUrls,
    };
  }
  return null;
}

/** 绑定里的 referenceUrls/options 支持 {{input}} 模板；数组值用 JSON 字符串展开。 */
export function resolveAsyncBinding(
  binding: AsyncBinding,
  context: TemplateContext,
): AsyncBinding {
  const referenceUrls: string[] = [];
  for (const entry of binding.referenceUrls) {
    const rendered = renderTemplate(entry, context).trim();
    const parsed = rendered.startsWith("[") ? parseJsonLoose(rendered) : null;
    const list = Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [rendered];
    for (const item of list) {
      if (/^https?:\/\//i.test(item)) referenceUrls.push(item);
    }
  }

  const options: JsonObject = {};
  for (const [key, value] of Object.entries(binding.options)) {
    options[key] = typeof value === "string" ? renderTemplate(value, context) : value;
  }

  return {
    type: binding.type,
    options,
    referenceUrls: Array.from(new Set(referenceUrls)).slice(0, 5),
  };
}

async function defaultEnqueueAsync(input: AsyncEnqueueInput): Promise<{ id: number }> {
  const configs = input.type === "image" ? await listImageConfigs() : await listVideoConfigs();
  const options = { ...input.options };
  const preferred = typeof options.provider === "string" ? options.provider.trim() : "";
  delete options.provider;
  const config = preferred
    ? configs.find((item) => item.provider === preferred) ??
      configs.find((item) => String(item.id) === preferred) ??
      null
    : configs[0];
  if (preferred && !config) {
    throw new PlatformError(
      "PROVIDER_NOT_CONFIGURED",
      "所选服务商未配置或已停用，请刷新后重新选择",
      503,
    );
  }
  if (!config) {
    // 与 createGeneration 一致：未配置服务商时创建本地占位任务。
    const [row] = await db
      .insert(aiTasks)
      .values({
        userId: input.userId,
        type: input.type,
        provider: "local",
        state: "running",
        progress: 5,
        prompt: input.prompt,
        options: { ...options, run_step_id: input.stepId },
        referenceUrls: input.referenceUrls,
        source: "run",
        sourceId: String(input.runId),
        runId: input.runId,
        message: "本地任务已创建",
        idempotencyKey: `run-step-${input.stepId}-a${input.attempt}`,
      })
      .returning();
    if (!row) throw new Error("创建本地生成任务失败");
    await db
      .update(aiTasks)
      .set({ providerTaskId: String(row.id) })
      .where(eq(aiTasks.id, row.id));
    return { id: row.id };
  }

  const task = await enqueueTask({
    userId: input.userId,
    type: input.type,
    provider: config.provider,
    apiConfigId: config.id,
    protocol: config.protocol ?? "",
    model: config.model,
    prompt: input.prompt,
    options: {
      ...options,
      run_step_id: input.stepId,
      api_config_id: config.id,
    },
    referenceUrls: input.referenceUrls,
    source: "run",
    sourceId: String(input.runId),
    runId: input.runId,
    idempotencyKey: `run-step-${input.stepId}-a${input.attempt}`,
  });
  await submitTaskNow(task.id);
  return { id: task.id };
}

export async function callSkillModel(input: AtomicCallModelInput): Promise<string> {
  const scene = sceneOf(input.version);
  const messages: Array<{ role: "system" | "user"; content: string }> = [];
  if (input.systemPrompt) messages.push({ role: "system", content: input.systemPrompt });
  messages.push({ role: "user", content: input.userPrompt });

  const context =
    input.userId !== undefined
      ? {
          userId: input.userId,
          runId: input.runId ?? null,
          stepId: input.stepId ?? null,
          stepKey: input.stepKey ?? "",
          capability: "text.generate" as const,
        }
      : undefined;
  const raw = await optionalScene(
    scene,
    (config, report) =>
      chatCompletion(config, messages, {
        temperature: temperatureOf(input.version),
        onUsage: report,
      }),
    context,
  );
  if (raw === null) {
    throw new PlatformError(
      "PROVIDER_NOT_CONFIGURED",
      `后台未启用 ${scene} 能力，无法执行该 Skill`,
      503,
    );
  }
  return raw;
}

export function parseOutput(raw: string, schema: unknown): unknown {
  const shape = asObject(schema);
  if (!Object.keys(shape).length) return { text: raw };

  if (shape.type === "string") {
    validateJsonSchema(shape, raw, "output");
    return raw;
  }

  const parsed = parseJsonLoose(raw);
  if (parsed === null || parsed === undefined) {
    throw new PlatformError("EXECUTION_FAILED", "模型输出不是有效 JSON");
  }
  validateJsonSchema(shape, parsed, "output");
  return parsed;
}

function declaredInputsOf(version: SkillVersionRow): Set<string> {
  const properties = asObject(asObject(version.inputSchema).properties);
  return new Set(Object.keys(properties));
}

async function markFailed(
  userId: number,
  run: RunRow,
  step: RunStepRow,
  error: unknown,
): Promise<void> {
  const now = new Date();
  const message = (error instanceof Error ? error.message : "执行失败").slice(0, 4_000);
  const kind = error instanceof PlatformError ? error.code : "EXECUTION_FAILED";

  await db
    .update(runSteps)
    .set({
      status: "failed",
      errorKind: kind,
      error: message,
      finishedAt: now,
      updateTime: now,
    })
    .where(eq(runSteps.id, step.id));

  await db
    .update(runs)
    .set({
      status: "failed",
      error: message,
      finishedAt: now,
      updateTime: now,
    })
    .where(and(eq(runs.id, run.id), eq(runs.userId, userId)));
}

export async function executeAtomicStep(
  userId: number,
  runId: number,
  options: ExecuteAtomicOptions = {},
): Promise<RunSummary> {
  const stepKey = (options.stepKey ?? "main").trim() || "main";
  const [run] = await db
    .select()
    .from(runs)
    .where(and(eq(runs.id, runId), eq(runs.userId, userId)))
    .limit(1);
  if (!run) throw new PlatformError("RUN_NOT_FOUND", "运行不存在", 404);
  if (run.status !== "queued" && run.status !== "running") {
    throw new PlatformError("RUN_BUSY", "运行当前状态不能执行", 409);
  }

  const [step] = await db
    .select()
    .from(runSteps)
    .where(and(eq(runSteps.runId, runId), eq(runSteps.stepKey, stepKey)))
    .limit(1);
  if (!step) throw new PlatformError("RUN_NOT_FOUND", "运行步骤不存在", 404);
  if (step.status !== "pending") {
    throw new PlatformError("RUN_BUSY", "步骤当前状态不能执行", 409);
  }
  if (!step.skillVersionId) {
    throw new PlatformError("EXECUTION_FAILED", "步骤没有绑定 Skill 版本");
  }

  const [version] = await db
    .select()
    .from(skillVersions)
    .where(eq(skillVersions.id, step.skillVersionId))
    .limit(1);
  if (!version) throw new PlatformError("VERSION_NOT_FOUND", "Skill 版本不存在", 404);

  const dagStep = parseDagManifest(run.manifestSnapshot).get(stepKey);
  const condition = dagStep?.when;
  if (condition) {
    const prior = await db
      .select({
        stepKey: runSteps.stepKey,
        status: runSteps.status,
        outputSnapshot: runSteps.outputSnapshot,
      })
      .from(runSteps)
      .where(eq(runSteps.runId, run.id));
    const outputs: JsonObject = {};
    for (const row of prior) {
      if (row.stepKey !== stepKey && (row.status === "succeeded" || row.status === "skipped")) {
        outputs[row.stepKey] = row.outputSnapshot;
      }
    }
    if (!conditionMatched(condition, { steps: outputs })) {
      const skippedAt = new Date();
      const [skipped] = await db
        .update(runSteps)
        .set({
          status: "skipped",
          errorKind: "",
          error: "",
          finishedAt: skippedAt,
          updateTime: skippedAt,
        })
        .where(and(eq(runSteps.id, step.id), eq(runSteps.status, "pending")))
        .returning();
      if (skipped) await advanceRun(run.id);
      return getRunSummary(userId, run.id);
    }
  }

  const now = new Date();
  await db
    .update(runs)
    .set({ status: "running", startedAt: run.startedAt ?? now, updateTime: now })
    .where(and(eq(runs.id, run.id), eq(runs.userId, userId)));

  const [claimed] = await db
    .update(runSteps)
    .set({ status: "running", startedAt: now, updateTime: now })
    .where(and(eq(runSteps.id, step.id), eq(runSteps.status, "pending")))
    .returning();
  if (!claimed) throw new PlatformError("RUN_BUSY", "步骤已被其他执行器领取", 409);

  try {
    await chargeStep(userId, run.id, claimed.id);

    const prior = await db
      .select({
        stepKey: runSteps.stepKey,
        status: runSteps.status,
        outputSnapshot: runSteps.outputSnapshot,
      })
      .from(runSteps)
      .where(eq(runSteps.runId, run.id));
    const stepsContext: Record<string, unknown> = {};
    for (const row of prior) {
      if (row.stepKey === stepKey) {
        // 循环步骤允许读取上一轮输出；首次执行时没有可用的自引用。
        if (dagStep?.loop && step.attempt > 1) stepsContext[row.stepKey] = row.outputSnapshot;
        continue;
      }
      if (row.status === "succeeded" || row.status === "skipped") {
        stepsContext[row.stepKey] = row.outputSnapshot;
      }
    }
    const inputs = resolveStepInputs(step.inputSnapshot, {
      inputs: asObject(run.inputs),
      steps: stepsContext,
    });
    validateJsonSchema(version.inputSchema, inputs, "inputs");

    if (version.executorType === "builtin_processor") {
      const processor = requireBuiltinProcessor(version.processorKey);
      const output = await processor({
        inputs,
        userId,
        runId: run.id,
        stepKey: step.stepKey,
        stepId: claimed.id,
      });
      validateJsonSchema(version.outputSchema, output, "output");

      const finishedAt = new Date();
      await db
        .update(runSteps)
        .set({
          status: "succeeded",
          outputSnapshot: output,
          finishedAt,
          updateTime: finishedAt,
        })
        .where(eq(runSteps.id, claimed.id));

      try {
        await maybeContinueLoop(run, step, dagStep, output);
      } catch (loopError) {
        console.error(`[runs] loop continuation ${step.id} failed:`, loopError);
      }
      await advanceRun(run.id);
      return getRunSummary(userId, run.id);
    }

    const manifest = asObject(run.manifestSnapshot);
    const dictionaryMap = asObject(manifest.dictionaries);
    const scoped = asObject(dictionaryMap[step.stepKey]);
    const dictionaries = (Object.keys(scoped).length
      ? scoped
      : dictionaryMap) as unknown as DictionarySnapshot;
    const context = {
      inputs,
      dictionaries,
      declaredInputs: declaredInputsOf(version),
    };
    const systemPrompt = renderTemplate(version.systemPrompt, context);
    const userPrompt = renderTemplate(version.userPromptTemplate, context);
    if (!systemPrompt && !userPrompt) {
      throw new PlatformError("INVALID_INPUT", "Skill 没有可执行的 Prompt 模板");
    }
    const promptSnapshot = [systemPrompt, userPrompt].filter(Boolean).join("\n\n");

    await db
      .update(runSteps)
      .set({ promptSnapshot, updateTime: new Date() })
      .where(eq(runSteps.id, claimed.id));

    const asyncBinding = asyncBindingOf(version);
    if (asyncBinding) {
      const binding = resolveAsyncBinding(asyncBinding, context);
      const enqueued = await (options.enqueueAsync ?? defaultEnqueueAsync)({
        userId,
        runId: run.id,
        stepId: claimed.id,
        type: binding.type,
        prompt: userPrompt || systemPrompt,
        options: binding.options,
        referenceUrls: binding.referenceUrls,
        attempt: claimed.attempt,
      });
      const waitingAt = new Date();
      await db
        .update(runSteps)
        .set({
          status: "waiting_async",
          aiTaskId: enqueued.id,
          promptSnapshot,
          leaseOwner: "",
          leaseExpiresAt: null,
          updateTime: waitingAt,
        })
        .where(and(eq(runSteps.id, claimed.id), eq(runSteps.status, "running")));
      return getRunSummary(userId, run.id);
    }

    const tracker = createBillingUsageTracker();
    const raw = await runWithBillingUsage(tracker, () =>
      (options.callModel ?? callSkillModel)({
        systemPrompt,
        userPrompt,
        version,
        userId,
        runId: run.id,
        stepId: claimed.id,
        stepKey,
      }),
    );
    const output = parseOutput(raw, version.outputSchema);

    const finishedAt = new Date();
    await db
      .update(runSteps)
      .set({
        status: "succeeded",
        outputSnapshot: output,
        promptSnapshot,
        finishedAt,
        updateTime: finishedAt,
      })
      .where(eq(runSteps.id, claimed.id));

    if (tracker.hasCalls) {
      try {
        await settleStep(userId, run.id, claimed.id, tracker.summary());
      } catch (settleError) {
        // 差额退款失败不影响已成功的步骤，记录后由后台对账。
        console.error(`[runs] settle step ${claimed.id} failed:`, settleError);
      }
    }

    try {
      await maybeContinueLoop(run, step, dagStep, output);
    } catch (loopError) {
      console.error(`[runs] loop continuation ${step.id} failed:`, loopError);
    }

    await advanceRun(run.id);

    return getRunSummary(userId, run.id);
  } catch (error) {
    try {
      await refundStep(userId, run.id, claimed.id);
    } catch (refundError) {
      console.error(`[runs] refund step ${claimed.id} failed:`, refundError);
    }
    await markFailed(userId, run, claimed, error);
    return getRunSummary(userId, run.id);
  }
}
