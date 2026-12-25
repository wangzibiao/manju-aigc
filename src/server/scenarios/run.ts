import { and, asc, eq } from "drizzle-orm";

import { db } from "@/server/db";
import { runSteps, runs, skillVersions, skills } from "@/server/db/schema";
import { snapshotDictionaries } from "@/server/dictionaries/store";
import { PlatformError } from "@/server/platform-error";
import {
  getActiveScenarioBySlug,
  stepsConfigOf,
  type ScenarioStepCondition,
  type ScenarioStepLoop,
  type ScenarioVersionRow,
} from "@/server/scenarios/store";
import { collectDictionaryRefs } from "@/server/skills/template";
import { findUserById } from "@/server/user-store";

import { isUniqueViolation, stableStringify, type RunRow, type RunStepRow } from "../runs/create";
import { inlineLeaseFields } from "../runs/lease";
import { quoteSkillPrice, type SkillPriceQuote } from "../runs/pricing";

type JsonObject = Record<string, unknown>;

export type CreateScenarioRunInput = {
  userId: number;
  scenarioSlug: string;
  inputs: Record<string, unknown>;
  idempotencyKey?: string;
  /** 触发来源：front / agent，写入 manifest 快照便于审计。 */
  source?: string;
  /** 执行驱动方式：inline 由调用方同步 driveRun（默认），worker 交给 RunWorker。 */
  driver?: "inline" | "worker";
};

export type PreparedStep = {
  stepKey: string;
  orderIndex: number;
  skillSlug: string;
  skillId: number;
  versionId: number;
  skillVersion: number;
  maxAttempts: number;
  inputs: JsonObject;
  dependsOn: string[];
  when?: ScenarioStepCondition;
  loop?: ScenarioStepLoop;
  price: SkillPriceQuote;
  dictionaries: unknown;
};

function asObject(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

async function findIdempotentRun(userId: number, key: string): Promise<RunRow | null> {
  if (!key) return null;
  const [row] = await db
    .select()
    .from(runs)
    .where(and(eq(runs.userId, userId), eq(runs.idempotencyKey, key)))
    .limit(1);
  return row ?? null;
}

function assertSameRequest(row: RunRow, scenarioSlug: string, inputs: JsonObject): void {
  const manifest = asObject(row.manifestSnapshot);
  const scenario = asObject(manifest.scenario);
  const sameScenario = String(scenario.slug ?? "") === scenarioSlug;
  const sameInputs = stableStringify(row.inputs) === stableStringify(inputs);
  if (!sameScenario || !sameInputs) {
    throw new PlatformError("IDEMPOTENCY_CONFLICT", "幂等键已用于不同的运行参数", 409);
  }
}

async function stepsOf(runId: number): Promise<RunStepRow[]> {
  return db
    .select()
    .from(runSteps)
    .where(eq(runSteps.runId, runId))
    .orderBy(asc(runSteps.orderIndex), asc(runSteps.id));
}

async function prepareSteps(version: ScenarioVersionRow): Promise<PreparedStep[]> {
  const configs = stepsConfigOf(version);
  const prepared: PreparedStep[] = [];
  for (let index = 0; index < configs.length; index += 1) {
    const step = configs[index]!;
    const [skill] = await db.select().from(skills).where(eq(skills.slug, step.skillSlug)).limit(1);
    if (!skill) {
      throw new PlatformError("SKILL_NOT_FOUND", `步骤 ${step.stepKey} 引用的 Skill 不存在`, 404);
    }
    if (skill.status !== "published") {
      throw new PlatformError(
        "SKILL_NOT_PUBLISHED",
        `步骤 ${step.stepKey} 引用的 Skill 已下线或未发布`,
        409,
      );
    }
    const [skillVersion] = await db
      .select()
      .from(skillVersions)
      .where(
        and(
          eq(skillVersions.skillId, skill.id),
          eq(skillVersions.version, step.skillVersion),
        ),
      )
      .limit(1);
    if (!skillVersion || skillVersion.status === "draft") {
      throw new PlatformError(
        "SKILL_NOT_PUBLISHED",
        `步骤 ${step.stepKey} 引用的 Skill 版本未发布`,
        409,
      );
    }

    const price = await quoteSkillPrice(skillVersion, "all");
    const dictionaries = await snapshotDictionaries(
      collectDictionaryRefs([skillVersion.systemPrompt, skillVersion.userPromptTemplate]),
    );
    prepared.push({
      stepKey: step.stepKey,
      orderIndex: index,
      skillSlug: step.skillSlug,
      skillId: skill.id,
      versionId: skillVersion.id,
      skillVersion: skillVersion.version,
      maxAttempts: skillVersion.maxAttempts,
      inputs: step.inputs,
      dependsOn: step.dependsOn,
      when: step.when,
      loop: step.loop,
      price,
      dictionaries,
    });
  }
  return prepared;
}

function manifestOf(
  scenario: { id: number; slug: string; title: string },
  version: { id: number; version: number },
  steps: PreparedStep[],
  totalPoints: number,
  source: string,
): JsonObject {
  return {
    schemaVersion: 1,
    kind: "scenario",
    source,
    scenario: {
      id: scenario.id,
      slug: scenario.slug,
      title: scenario.title,
      version: version.version,
      versionId: version.id,
    },
    steps: steps.map((step) => ({
      stepKey: step.stepKey,
      orderIndex: step.orderIndex,
      skillSlug: step.skillSlug,
      skillVersion: step.skillVersion,
      versionId: step.versionId,
      inputs: step.inputs,
      dependsOn: step.dependsOn,
      ...(step.when ? { when: step.when } : {}),
      ...(step.loop ? { loop: step.loop } : {}),
    })),
    dictionaries: Object.fromEntries(steps.map((step) => [step.stepKey, step.dictionaries])),
    pricing: {
      total: totalPoints,
      steps: Object.fromEntries(steps.map((step) => [step.stepKey, step.price])),
    },
  };
}

export async function createScenarioRun(
  input: CreateScenarioRunInput,
): Promise<{ run: RunRow; steps: RunStepRow[]; estimatePoints: number }> {
  const scenarioSlug = input.scenarioSlug.trim().toLowerCase();
  if (!scenarioSlug) throw new PlatformError("INVALID_INPUT", "缺少 scenarioSlug");
  if (!input.inputs || typeof input.inputs !== "object" || Array.isArray(input.inputs)) {
    throw new PlatformError("INVALID_INPUT", "inputs 必须是 JSON 对象");
  }
  const inputs = input.inputs;
  const idempotencyKey = (input.idempotencyKey ?? "").trim();
  if (idempotencyKey.length > 64) {
    throw new PlatformError("INVALID_INPUT", "幂等键不能超过 64 个字符");
  }

  const existing = await findIdempotentRun(input.userId, idempotencyKey);
  if (existing) {
    assertSameRequest(existing, scenarioSlug, inputs);
    return {
      run: existing,
      steps: await stepsOf(existing.id),
      estimatePoints: existing.estimatePoints,
    };
  }

  const active = await getActiveScenarioBySlug(scenarioSlug);
  if (!active) {
    throw new PlatformError("SKILL_NOT_PUBLISHED", "场景不存在或尚未发布", 409);
  }

  const steps = await prepareSteps(active.version);
  const totalPoints = steps.reduce((sum, step) => sum + step.price.points, 0);
  if (active.version.maxPoints > 0 && totalPoints > active.version.maxPoints) {
    throw new PlatformError(
      "BILLING_NOT_CONFIGURED",
      `场景预估 ${totalPoints} 点，超过预算上限 ${active.version.maxPoints} 点`,
      409,
    );
  }

  const user = await findUserById(input.userId);
  if (!user) throw new PlatformError("INVALID_INPUT", "用户不存在", 404);
  if (totalPoints > user.points) {
    throw new PlatformError(
      "INSUFFICIENT_POINTS",
      `点数不足，本次预计需要 ${totalPoints} 点，当前余额 ${user.points} 点`,
      402,
    );
  }

  const source = (input.source ?? "front").trim().slice(0, 16) || "front";
  const manifest = manifestOf(active.scenario, active.version, steps, totalPoints, source);

  try {
    const created = await db.transaction(async (tx) => {
      const [run] = await tx
        .insert(runs)
        .values({
          userId: input.userId,
          kind: "scenario",
          scenarioId: active.scenario.id,
          scenarioVersionId: active.version.id,
          manifestSnapshot: manifest,
          pricingSnapshot: { total: totalPoints, steps: manifest.pricing },
          idempotencyKey,
          status: "queued",
          estimatePoints: totalPoints,
          inputs,
        })
        .returning();
      if (!run) throw new Error("创建运行失败");

      const createdSteps: RunStepRow[] = [];
      const now = new Date();
      for (const step of steps) {
        const [row] = await tx
          .insert(runSteps)
          .values({
            runId: run.id,
            stepKey: step.stepKey,
            orderIndex: step.orderIndex,
            stepKind: "skill",
            skillId: step.skillId,
            skillVersionId: step.versionId,
            status: "pending",
            attempt: 1,
            maxAttempts: step.maxAttempts,
            inputSnapshot: step.inputs,
            priceSnapshot: step.price,
            estimatedPoints: step.price.points,
            nextRunAt: step.dependsOn.length === 0 ? now : null,
            ...(input.driver === "worker" ? {} : inlineLeaseFields(run.id, now)),
          })
          .returning();
        if (!row) throw new Error("创建运行步骤失败");
        createdSteps.push(row);
      }

      return { run, steps: createdSteps };
    });

    return { ...created, estimatePoints: totalPoints };
  } catch (error) {
    if (!isUniqueViolation(error) || !idempotencyKey) throw error;
    const raced = await findIdempotentRun(input.userId, idempotencyKey);
    if (!raced) throw error;
    assertSameRequest(raced, scenarioSlug, inputs);
    return { run: raced, steps: await stepsOf(raced.id), estimatePoints: raced.estimatePoints };
  }
}
