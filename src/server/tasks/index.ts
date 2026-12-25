import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";


import { vendorLabelForProvider } from "@/lib/provider-labels";
import { AiError } from "@/server/ai";
import {
  prechargeBillingPoints,
  type BillingDynamicRules,
} from "@/server/billing-dynamic";
import { resolveDynamicRulesForScene } from "@/server/billing-points";
import type { CostUsage } from "@/server/cost-pricing";
import { prechargeMethodPoints, type MethodPricing } from "@/server/method-pricing";
import { computeCostYuan } from "@/server/cost-pricing";
import { db } from "@/server/db";
import { aiTasks, modelCalls, runs } from "@/server/db/schema";
import { loadImageConfigById } from "@/server/image";
import {
  channelFromConfig,
  classifyAiError,
  pollGenerate,
  submitGenerate,
  type Channel,
} from "@/server/providers";
import { adjustUserPointsTx } from "@/server/user-store";
import { loadVideoConfigById } from "@/server/video";

export type AiTaskRow = typeof aiTasks.$inferSelect;

export type EnqueueTaskInput = {
  userId: number;
  type: "image" | "video";
  provider: string;
  apiConfigId?: number;
  protocol?: string;
  model?: string;
  prompt: string;
  options: Record<string, unknown>;
  referenceUrls: string[];
  source?: "tool" | "canvas" | "run" | "comic" | "ecom" | "agent" | "openapi";
  sourceId?: string;
  nodeId?: number;
  runId?: number;
  idempotencyKey?: string;
  deadlineMs?: number;
  billing?: {
    points: number;
    scene: string;
    remark?: string;
    dynamicRules?: BillingDynamicRules;
    pricing?: MethodPricing;
    usage?: CostUsage;
  };
};

const IMAGE_DEADLINE_MS = 10 * 60 * 1000;
const VIDEO_DEADLINE_MS = 30 * 60 * 1000;
const MAX_SUBMIT_ATTEMPTS = 3;
const MAX_POLL_FAILURES = 8;
const BASE_POLL_MS = 5_000;
const MAX_POLL_MS = 60_000;

function deadlineOf(type: "image" | "video", override?: number): Date {
  const base = type === "video" ? VIDEO_DEADLINE_MS : IMAGE_DEADLINE_MS;
  return new Date(Date.now() + (Number(override) > 0 ? Number(override) : base));
}

function pollDelayMs(failures: number, baseMs = BASE_POLL_MS): number {
  return Math.min(MAX_POLL_MS, baseMs * 2 ** Math.max(0, failures));
}

/** 渠道可选 poll_interval_ms / deadline_ms，落在配置 params 里，缺省用内置值。 */
function channelPollMs(channel: Channel | null): number {
  const value = Number(channel?.params.pollIntervalMs);
  return Number.isFinite(value) && value >= 1_000 ? Math.min(value, 5 * 60_000) : BASE_POLL_MS;
}

/** 429 的 Retry-After 优先于指数退避，但最多等 5 分钟。 */
function retryDelayMs(cause: unknown, failures: number, baseMs = BASE_POLL_MS): number {
  const retryAfter = cause instanceof AiError ? Number(cause.retryAfterMs) || 0 : 0;
  return Math.min(5 * 60_000, Math.max(pollDelayMs(failures, baseMs), retryAfter));
}

function inferSource(options: Record<string, unknown>): {
  source: EnqueueTaskInput["source"];
  sourceId: string;
  nodeId?: number;
} {
  const projectId = Number(options.project_id);
  const nodeId = Number(options.node_id);
  if (Number.isFinite(projectId) && projectId > 0) {
    return {
      source: "canvas",
      sourceId: String(projectId),
      nodeId: Number.isFinite(nodeId) && nodeId > 0 ? nodeId : undefined,
    };
  }
  return { source: "tool", sourceId: "" };
}

export async function enqueueTask(input: EnqueueTaskInput): Promise<AiTaskRow> {
  if (input.idempotencyKey) {
    const [existing] = await db
      .select()
      .from(aiTasks)
      .where(
        and(eq(aiTasks.userId, input.userId), eq(aiTasks.idempotencyKey, input.idempotencyKey)),
      )
      .limit(1);
    if (existing) return existing;
  }

  const channelConfig = input.apiConfigId
    ? input.type === "image"
      ? await loadImageConfigById(input.apiConfigId)
      : await loadVideoConfigById(input.apiConfigId)
    : null;
  const configDeadlineMs = Number(channelConfig?.params?.deadlineMs);
  const deadlineMs =
    input.deadlineMs ??
    (Number.isFinite(configDeadlineMs) && configDeadlineMs > 0
      ? Math.min(configDeadlineMs, 60 * 60_000)
      : undefined);
  const taskOptions: Record<string, unknown> = {
    ...input.options,
    ...(input.apiConfigId ? { api_config_id: input.apiConfigId } : {}),
    ...(channelConfig?.name ? { api_config_name: channelConfig.name } : {}),
    ...(input.provider ? { api_vendor: vendorLabelForProvider(input.provider) } : {}),
  };

  const inferred = inferSource(input.options);
  const source = input.source ?? inferred.source;
  const sourceId = input.sourceId ?? inferred.sourceId;
  const nodeId = input.nodeId ?? inferred.nodeId;

  const billing = input.billing;
  const billingRules = billing
    ? (billing.dynamicRules ?? (await resolveDynamicRulesForScene(billing.scene)))
    : undefined;
  const precharge = billing
    ? billing.pricing
      ? prechargeMethodPoints(billing.pricing, billing.usage, new Date())
      : prechargeBillingPoints(billing.points, billingRules, new Date())
    : null;
  const prechargedPoints = precharge?.points ?? 0;
  const chargeRemark =
    billing && precharge?.isPeak
      ? `${billing.remark ?? "AI 任务预扣"} · 峰时 ×${precharge.peakFactor}，预扣 ${prechargedPoints} 点`
      : billing?.remark ?? "AI 任务预扣";

  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(aiTasks)
      .values({
        userId: input.userId,
        type: input.type,
        provider: input.provider,
        providerTaskId: "",
        state: "queued",
        progress: 5,
        prompt: input.prompt,
        options: taskOptions,
        referenceUrls: input.referenceUrls,
        source: source ?? "tool",
        sourceId: sourceId ?? "",
        nodeId: nodeId ?? null,
        runId: input.runId ?? null,
        apiConfigId: input.apiConfigId ?? null,
        protocol: input.protocol ?? "",
        model: input.model ?? "",
        message: "任务已入队",
        deadlineAt: deadlineOf(input.type, deadlineMs),
        idempotencyKey: input.idempotencyKey ?? "",
        pointsCost: prechargedPoints,
        nextPollAt: new Date(),
      })
      .returning();
    if (!row) throw new Error("创建生成任务失败");

    await tx.update(aiTasks).set({ providerTaskId: String(row.id) }).where(eq(aiTasks.id, row.id));

    let charged = 0;
    const points = prechargedPoints;
    if (points > 0 && billing) {
      await adjustUserPointsTx(tx, {
        userId: input.userId,
        points: -points,
        scene: `ai:${billing.scene ?? input.type}`,
        refType: "ai_task",
        refId: String(row.id),
        remark: chargeRemark,
      });
      charged = points;
    }

    const [updated] = await tx
      .update(aiTasks)
      .set({ pointsCharged: charged })
      .where(eq(aiTasks.id, row.id))
      .returning();
    return updated ?? row;
  });
}

function optionsOf(row: AiTaskRow): Record<string, unknown> {
  return (row.options ?? {}) as Record<string, unknown>;
}

async function configOf(row: AiTaskRow) {
  if (!row.apiConfigId) return null;
  return row.type === "image"
    ? loadImageConfigById(row.apiConfigId)
    : loadVideoConfigById(row.apiConfigId);
}

async function finishTask(
  row: AiTaskRow,
  patch: {
    state: "succeeded" | "failed" | "expired" | "canceled";
    assets?: unknown[];
    message: string;
    error?: string;
    errorKind?: string;
    units?: number;
    unitLabel?: string;
  },
  leaseOwner?: string,
): Promise<AiTaskRow | null> {
  // 仅成功任务计入上游成本：按当前渠道 params 的成本配置与实际产出量实时计算。
  let upstreamCost = 0;
  if (patch.state === "succeeded") {
    const costConfig = await configOf(row);
    if (costConfig) {
      const options = optionsOf(row);
      const units = Math.max(0, Number(patch.units) || 0);
      if (row.type === "video") {
        const seconds = units || Number(options.duration) || 5;
        const resolution =
          (typeof options.resolution === "string" && options.resolution.trim()) ||
          String(costConfig.params?.resolution ?? "720P");
        upstreamCost = computeCostYuan(costConfig.params, {
          units: seconds,
          unitLabel: "second",
          seconds,
          resolution,
        });
      } else {
        const images =
          units ||
          (Array.isArray(patch.assets) ? patch.assets.length : 0) ||
          Number(options.count) ||
          1;
        upstreamCost = computeCostYuan(costConfig.params, {
          units: images,
          unitLabel: "image",
          images,
        });
      }
    }
  }
  const rawCost = upstreamCost.toFixed(6);
  const finished = await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(aiTasks)
      .set({
        state: patch.state,
        progress: 100,
        assets: patch.assets ?? [],
        message: patch.message,
        error: patch.error ?? "",
        errorKind: patch.errorKind ?? "",
        units: patch.units ?? 0,
        unitLabel: patch.unitLabel ?? "",
        upstreamCost: rawCost,
        finishedAt: new Date(),
        nextPollAt: null,
        leaseOwner: "",
        leaseExpiresAt: null,
        updateTime: new Date(),
      })
      .where(
        and(
          eq(aiTasks.id, row.id),
          inArray(aiTasks.state, ["queued", "running"]),
          leaseOwner ? eq(aiTasks.leaseOwner, leaseOwner) : undefined,
        ),
      )
      .returning();
    if (!updated) return null;

    const failed = patch.state !== "succeeded";
    if (failed && updated.pointsCharged > 0 && updated.pointsRefunded === 0) {
      await adjustUserPointsTx(tx, {
        userId: updated.userId,
        points: updated.pointsCharged,
        scene: `ai_refund:${updated.type}`,
        refType: "ai_task",
        refId: String(updated.id),
        remark: "生成失败，退回点数",
      });
      await tx
        .update(aiTasks)
        .set({ pointsRefunded: updated.pointsCharged })
        .where(eq(aiTasks.id, updated.id));
      updated.pointsRefunded = updated.pointsCharged;
    }

    if (!failed && updated.runId) {
      await tx
        .update(runs)
        .set({
          actualPoints: sql`${runs.actualPoints} + ${updated.pointsCharged}`,
          updateTime: new Date(),
        })
        .where(eq(runs.id, updated.runId));
    }

    if (updated.runId && Number(updated.upstreamCost ?? 0) > 0) {
      // 与 model_calls.raw_cost 保持同一口径累计 Run 成本。
      await tx
        .update(runs)
        .set({
          actualCost: sql`${runs.actualCost} + ${rawCost}::numeric`,
          updateTime: new Date(),
        })
        .where(eq(runs.id, updated.runId));
    }

    await tx.insert(modelCalls).values({
      userId: updated.userId,
      runId: updated.runId ?? null,
      stepKey: updated.source,
      capability: updated.type === "image" ? "image.generate" : "video.generate",
      provider: updated.provider,
      model: updated.model ?? "",
      status: failed ? "failed" : "succeeded",
      units: patch.units ?? 0,
      unitLabel: patch.unitLabel ?? "",
      rawCost,
      latencyMs: Math.max(0, Date.now() - updated.createTime.getTime()),
      requestHash: updated.idempotencyKey,
      error: patch.error ?? "",
      meta: {
        task_id: updated.id,
        protocol: updated.protocol,
        api_config_id: updated.apiConfigId ?? null,
        api_config_name:
          typeof optionsOf(updated).api_config_name === "string"
            ? optionsOf(updated).api_config_name
            : "",
        api_vendor: vendorLabelForProvider(updated.provider),
      },
    });

    return updated;
  });

  if (finished?.runId) {
    try {
      const { onAiTaskFinished } = await import("@/server/runs/resume");
      await onAiTaskFinished(finished);
    } catch (cause) {
      console.error(`[ai-task] resume run ${finished.runId} failed:`, cause);
    }
  }
  return finished;
}

async function markRunning(
  row: AiTaskRow,
  patch: {
    providerTaskId?: string;
    progress: number;
    message: string;
    nextPollAt: Date;
    pollFailures?: number;
    attempts?: number;
    errorKind?: string;
  },
  leaseOwner?: string,
): Promise<AiTaskRow | null> {
  const [updated] = await db
    .update(aiTasks)
    .set({
      state: "running",
      providerTaskId: patch.providerTaskId || row.providerTaskId,
      progress: patch.progress,
      message: patch.message,
      nextPollAt: patch.nextPollAt,
      pollFailures: patch.pollFailures ?? row.pollFailures,
      attempts: patch.attempts ?? row.attempts,
      errorKind: patch.errorKind ?? "",
      submittedAt: row.submittedAt ?? new Date(),
      leaseOwner: leaseOwner ?? "",
      leaseExpiresAt: leaseOwner ? new Date(Date.now() + 60_000) : null,
      updateTime: new Date(),
    })
    .where(
      and(
        eq(aiTasks.id, row.id),
        inArray(aiTasks.state, ["queued", "running"]),
        leaseOwner ? eq(aiTasks.leaseOwner, leaseOwner) : undefined,
      ),
    )
    .returning();
  return updated ?? null;
}

type RunOptions = { throwOnFailure?: boolean; leaseOwner?: string };

const FAILOVER_RETRYABLE_KINDS = [
  "network",
  "timeout",
  "rate_limit",
  "upstream",
  "invalid_response",
];

function isRetryableErrorKind(errorKind: string): boolean {
  return FAILOVER_RETRYABLE_KINDS.includes(errorKind);
}

function routeCandidateIds(row: AiTaskRow): number[] {
  const raw = optionsOf(row).route_config_ids;
  const ids: number[] = [];
  if (Array.isArray(raw)) {
    for (const value of raw) {
      const id = Number(value);
      if (Number.isInteger(id) && id > 0 && !ids.includes(id)) ids.push(id);
    }
  }
  if (row.apiConfigId && !ids.includes(row.apiConfigId)) ids.unshift(row.apiConfigId);
  return ids;
}

async function configForTask(row: AiTaskRow, configId: number) {
  const config =
    row.type === "image"
      ? await loadImageConfigById(configId)
      : await loadVideoConfigById(configId);
  return config && config.endpoint ? config : null;
}

async function switchTaskConfig(
  row: AiTaskRow,
  config: { id: number; name?: string; provider: string; protocol?: string; model?: string },
  leaseOwner?: string,
): Promise<AiTaskRow | null> {
  const nextOptions: Record<string, unknown> = {
    ...optionsOf(row),
    api_config_id: config.id,
    ...(config.name ? { api_config_name: config.name } : {}),
    api_vendor: vendorLabelForProvider(config.provider),
  };
  const [updated] = await db
    .update(aiTasks)
    .set({
      apiConfigId: config.id,
      provider: config.provider,
      protocol: config.protocol || row.protocol,
      model: config.model || "",
      options: nextOptions,
      errorKind: "",
      message: "主渠道不可用，已切换备用渠道",
      updateTime: new Date(),
    })
    .where(
      and(
        eq(aiTasks.id, row.id),
        inArray(aiTasks.state, ["queued", "running"]),
        leaseOwner ? eq(aiTasks.leaseOwner, leaseOwner) : undefined,
      ),
    )
    .returning();
  return updated ?? null;
}

async function submitRow(row: AiTaskRow, options: RunOptions = {}): Promise<AiTaskRow | null> {
  if (row.provider === "local") return row;

  if (row.deadlineAt && row.deadlineAt.getTime() <= Date.now()) {
    return finishTask(
      row,
      { state: "expired", message: "任务超时，已终止", errorKind: "timeout" },
      options.leaseOwner,
    );
  }

  const candidates = routeCandidateIds(row);
  if (!row.apiConfigId || !candidates.length) {
    const failed = await finishTask(
      row,
      {
        state: "failed",
        message: "服务商配置已删除，请重新创建任务",
        error: "config_not_found",
        errorKind: "config",
      },
      options.leaseOwner,
    );
    if (options.throwOnFailure) throw new AiError("服务商配置已删除，请重新创建任务");
    return failed;
  }

  let startIndex = candidates.indexOf(row.apiConfigId);
  if (startIndex < 0) startIndex = 0;
  let activeRow = row;
  let lastCause: unknown = null;

  for (let index = startIndex; index < candidates.length; index += 1) {
    const configId = candidates[index];
    const config = await configForTask(row, configId);
    if (!config) {
      if (index === startIndex) {
        const failed = await finishTask(
          activeRow,
          {
            state: "failed",
            message: "服务商配置已删除，请重新创建任务",
            error: "config_not_found",
            errorKind: "config",
          },
          options.leaseOwner,
        );
        if (options.throwOnFailure) throw new AiError("服务商配置已删除，请重新创建任务");
        return failed;
      }
      lastCause = new AiError("备用渠道配置不存在或缺少接口地址", 503, "config");
      continue;
    }

    if (configId !== activeRow.apiConfigId) {
      const switched = await switchTaskConfig(activeRow, config, options.leaseOwner);
      if (!switched) return activeRow;
      activeRow = switched;
    }

    let channel: Channel | null = null;
    try {
      channel = channelFromConfig(
        { ...config, protocol: config.protocol || activeRow.protocol },
        row.type === "image" ? "image.generate" : "video.generate",
      );
      const taskOptions = optionsOf(activeRow);
      const outcome = await submitGenerate(channel, {
        capability: row.type === "image" ? "image.generate" : "video.generate",
        prompt: row.prompt,
        negativePrompt:
          typeof taskOptions.negative_prompt === "string"
            ? taskOptions.negative_prompt
            : undefined,
        aspectRatio:
          typeof taskOptions.aspect_ratio === "string" ? taskOptions.aspect_ratio : undefined,
        resolution:
          typeof taskOptions.resolution === "string" ? taskOptions.resolution : undefined,
        duration: Number(taskOptions.duration) || undefined,
        count: Number(taskOptions.count) || undefined,
        referenceUrls: Array.isArray(row.referenceUrls) ? (row.referenceUrls as string[]) : [],
      });

      if (outcome.status === "succeeded") {
        return finishTask(
          activeRow,
          {
            state: "succeeded",
            assets: outcome.assets,
            message: outcome.message,
            units:
              row.type === "video"
                ? Number(taskOptions.duration) || 5
                : outcome.assets.length,
            unitLabel: row.type === "video" ? "second" : "image",
          },
          options.leaseOwner,
        );
      }

      return markRunning(
        activeRow,
        {
          providerTaskId: outcome.providerTaskId,
          progress: outcome.progress,
          message: outcome.message,
          nextPollAt: new Date(Date.now() + channelPollMs(channel)),
          attempts: activeRow.attempts + 1,
        },
        options.leaseOwner,
      );
    } catch (cause) {
      lastCause = cause;
      const message = cause instanceof Error ? cause.message : "任务提交失败";
      const errorKind = classifyAiError(cause);
      const retryable = isRetryableErrorKind(errorKind);
      const hasNextCandidate = index + 1 < candidates.length;
      if (retryable && hasNextCandidate) {
        continue;
      }
      const attempts = activeRow.attempts + 1;
      if (retryable && attempts < MAX_SUBMIT_ATTEMPTS) {
        const [updated] = await db
          .update(aiTasks)
          .set({
            attempts,
            message,
            errorKind,
            nextPollAt: new Date(
              Date.now() + retryDelayMs(cause, attempts, channelPollMs(channel)),
            ),
            leaseOwner: "",
            leaseExpiresAt: null,
            updateTime: new Date(),
          })
          .where(
            and(
              eq(aiTasks.id, activeRow.id),
              inArray(aiTasks.state, ["queued", "running"]),
              options.leaseOwner ? eq(aiTasks.leaseOwner, options.leaseOwner) : undefined,
            ),
          )
          .returning();
        return updated ?? activeRow;
      }
      const failed = await finishTask(
        activeRow,
        { state: "failed", message, error: message, errorKind },
        options.leaseOwner,
      );
      if (options.throwOnFailure) {
        throw cause instanceof Error ? cause : new AiError(message);
      }
      return failed;
    }
  }

  const message = lastCause instanceof Error ? lastCause.message : "任务提交失败";
  const errorKind = lastCause ? classifyAiError(lastCause) : "config";
  const failed = await finishTask(
    activeRow,
    { state: "failed", message, error: message, errorKind },
    options.leaseOwner,
  );
  if (options.throwOnFailure) {
    throw lastCause instanceof Error ? lastCause : new AiError(message);
  }
  return failed;
}

async function pollRow(row: AiTaskRow, options: RunOptions = {}): Promise<AiTaskRow | null> {
  if (row.provider === "local") return row;
  if (row.state !== "running") return row;

  if (row.deadlineAt && row.deadlineAt.getTime() <= Date.now()) {
    return finishTask(row, { state: "expired", message: "任务超时，已终止", errorKind: "timeout" });
  }
  if (!row.providerTaskId || row.providerTaskId === String(row.id)) {
    return finishTask(row, {
      state: "failed",
      message: "未取得服务商任务 ID，无法查询结果",
      error: "missing_provider_task_id",
      errorKind: "invalid_response",
    });
  }

  const config = await configOf(row);
  if (!config) {
    return finishTask(
      row,
      {
        state: "failed",
        message: "服务商配置已删除，请重新创建任务",
        error: "config_not_found",
        errorKind: "config",
      },
      options.leaseOwner,
    );
  }

  let channel: Channel | null = null;
  try {
    channel = channelFromConfig(
      { ...config, protocol: config.protocol || row.protocol },
      row.type === "image" ? "image.generate" : "video.generate",
    );
    const outcome = await pollGenerate(channel, row.providerTaskId);

    if (outcome.status === "succeeded") {
      return finishTask(
        row,
        {
          state: "succeeded",
          assets: outcome.assets,
          message: outcome.message,
          units: row.type === "video" ? Number(optionsOf(row).duration) || 5 : outcome.assets.length,
          unitLabel: row.type === "video" ? "second" : "image",
        },
        options.leaseOwner,
      );
    }

    if (outcome.status === "failed") {
      if (outcome.retryable && row.pollFailures + 1 < 3) {
        return markRunning(
          row,
          {
            progress: row.progress,
            message: outcome.error,
            nextPollAt: new Date(
              Date.now() + pollDelayMs(row.pollFailures + 1, channelPollMs(channel)),
            ),
            pollFailures: row.pollFailures + 1,
            errorKind: outcome.errorKind,
          },
          options.leaseOwner,
        );
      }
      return finishTask(
        row,
        {
          state: "failed",
          message: outcome.error,
          error: outcome.error,
          errorKind: outcome.errorKind,
        },
        options.leaseOwner,
      );
    }

    return markRunning(
      row,
      {
        progress: Math.max(row.progress, outcome.progress),
        message: outcome.message,
        nextPollAt: new Date(Date.now() + channelPollMs(channel)),
        pollFailures: 0,
      },
      options.leaseOwner,
    );
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "任务查询失败";
    const errorKind = classifyAiError(cause);
    const retryable = ["network", "timeout", "rate_limit", "upstream", "invalid_response"].includes(
      errorKind,
    );
    const pollFailures = row.pollFailures + 1;
    if (retryable && pollFailures < MAX_POLL_FAILURES) {
      return markRunning(
        row,
        {
          progress: row.progress,
          message,
          nextPollAt: new Date(
            Date.now() + retryDelayMs(cause, pollFailures, channelPollMs(channel)),
          ),
          pollFailures,
          errorKind,
        },
        options.leaseOwner,
      );
    }
    return finishTask(
      row,
      { state: "failed", message, error: message, errorKind },
      options.leaseOwner,
    );
  }
}

export async function getTask(taskId: number): Promise<AiTaskRow | null> {
  const [row] = await db.select().from(aiTasks).where(eq(aiTasks.id, taskId)).limit(1);
  return row ?? null;
}

export async function getTaskForUser(taskId: number, userId: number): Promise<AiTaskRow | null> {
  const [row] = await db
    .select()
    .from(aiTasks)
    .where(and(eq(aiTasks.id, taskId), eq(aiTasks.userId, userId)))
    .limit(1);
  return row ?? null;
}

/** 创建任务后立即提交一次，保持工具页/画布原有的同步返回语义。 */
export async function submitTaskNow(
  taskId: number,
  options: RunOptions = {},
): Promise<AiTaskRow | null> {
  const row = await getTask(taskId);
  if (!row || row.state !== "queued") return row;
  return submitRow(row, options);
}

/** 懒轮询兜底：画布/详情页请求时顺带推进一次。 */
export async function pollTaskNow(taskId: number): Promise<AiTaskRow | null> {
  const row = await getTask(taskId);
  if (!row || row.state !== "running") return row;
  return pollRow(row);
}

/** 用户取消排队中/生成中的任务，已扣点数在 finishTask 里退回。 */
export async function cancelTask(taskId: number, userId: number): Promise<AiTaskRow | null> {
  const row = await getTaskForUser(taskId, userId);
  if (!row) return null;
  if (row.state !== "queued" && row.state !== "running") return row;
  return finishTask(row, { state: "canceled", message: "任务已取消" });
}

/** Worker 领取到期任务（Postgres 行锁 + 跳过已锁定行）。 */
export async function claimDueTasks(workerId: string, limit = 20): Promise<AiTaskRow[]> {
  return db.transaction(async (tx) => {
    const due = await tx
      .select()
      .from(aiTasks)
      .where(
        and(
          inArray(aiTasks.state, ["queued", "running"]),
          inArray(aiTasks.type, ["image", "video"]),
          or(isNull(aiTasks.nextPollAt), lt(aiTasks.nextPollAt, new Date())),
          or(isNull(aiTasks.leaseExpiresAt), lt(aiTasks.leaseExpiresAt, new Date())),
        ),
      )
      .orderBy(sql`${aiTasks.nextPollAt} asc nulls first`, aiTasks.id)
      .limit(limit)
      .for("update", { skipLocked: true });
    const claimable = due.filter((row) => row.provider !== "local");
    if (!claimable.length) return [];
    return tx
      .update(aiTasks)
      .set({
        leaseOwner: workerId,
        leaseExpiresAt: new Date(Date.now() + 60_000),
        updateTime: new Date(),
      })
      .where(inArray(aiTasks.id, claimable.map((row) => row.id)))
      .returning();
  });
}

export async function processDueTask(row: AiTaskRow, options: RunOptions = {}): Promise<void> {
  if (row.state === "queued") {
    await submitRow(row, options);
    return;
  }
  await pollRow(row, options);
}
