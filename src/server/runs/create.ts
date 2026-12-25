import { and, asc, eq } from "drizzle-orm";

import { prechargeBillingPoints } from "@/server/billing-dynamic";
import { db } from "@/server/db";
import { runSteps, runs } from "@/server/db/schema";
import { snapshotDictionaries } from "@/server/dictionaries/store";
import { PlatformError } from "@/server/platform-error";
import { collectDictionaryRefs } from "@/server/skills/template";
import { getActiveSkillVersion, getSkillBySlug } from "@/server/skills/versioning";
import { validateJsonSchema } from "@/server/skills/validate";
import { findUserById } from "@/server/user-store";

import { quoteSkillPrice, type SkillPriceQuote } from "./pricing";
import { getRunLedger, type RunLedgerEntry } from "./billing";
import { inlineLeaseFields } from "./lease";

export type RunRow = typeof runs.$inferSelect;
export type RunStepRow = typeof runSteps.$inferSelect;

export type CreateSkillRunInput = {
  userId: number;
  skillSlug: string;
  inputs: Record<string, unknown>;
  idempotencyKey?: string;
  /** 执行驱动方式：inline 由调用方同步 driveRun（默认），worker 交给 RunWorker。 */
  driver?: "inline" | "worker";
};

export type RunSummaryStep = {
  id: number;
  stepKey: string;
  orderIndex: number;
  status: string;
  attempt: number;
  output: unknown;
  error: string;
  estimatedPoints: number;
  chargedPoints: number;
  refundedPoints: number;
};

export type RunSummary = {
  id: number;
  status: string;
  kind: string;
  skillSlug: string;
  skillVersion: number;
  estimatePoints: number;
  actualPoints: number;
  output: unknown;
  error: string;
  steps: RunSummaryStep[];
  ledger: RunLedgerEntry[];
};

type JsonObject = Record<string, unknown>;

function asObject(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as JsonObject;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function inputObject(value: Record<string, unknown>): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new PlatformError("INVALID_INPUT", "inputs 必须是 JSON 对象");
  }
  return value;
}

function idempotencyOf(value: string | undefined): string {
  const key = (value ?? "").trim();
  if (key.length > 64) throw new PlatformError("INVALID_INPUT", "幂等键不能超过 64 个字符");
  return key;
}

export function isUniqueViolation(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: unknown }).code === "23505",
  );
}

async function findIdempotentRun(
  userId: number,
  key: string,
): Promise<RunRow | null> {
  if (!key) return null;
  const [row] = await db
    .select()
    .from(runs)
    .where(and(eq(runs.userId, userId), eq(runs.idempotencyKey, key)))
    .limit(1);
  return row ?? null;
}

function assertSameRequest(row: RunRow, skillSlug: string, inputs: Record<string, unknown>): void {
  const manifest = asObject(row.manifestSnapshot);
  const skill = asObject(manifest.skill);
  const sameSkill = String(skill.slug ?? "") === skillSlug;
  const sameInputs = stableStringify(row.inputs) === stableStringify(inputs);
  if (!sameSkill || !sameInputs) {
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

function manifestOf(input: {
  skill: { id: number; slug: string; name: string };
  version: { id: number; version: number; systemPrompt: string; userPromptTemplate: string };
  inputs: Record<string, unknown>;
  dictionaries: unknown;
  price: SkillPriceQuote;
}): JsonObject {
  return {
    schemaVersion: 1,
    kind: "skill",
    skill: {
      id: input.skill.id,
      slug: input.skill.slug,
      name: input.skill.name,
      version: input.version.version,
      versionId: input.version.id,
    },
    steps: [
      {
        stepKey: "main",
        orderIndex: 0,
        skillSlug: input.skill.slug,
        skillVersion: input.version.version,
        inputs: input.inputs,
      },
    ],
    dictionaries: input.dictionaries,
    prompt: {
      systemPrompt: input.version.systemPrompt,
      userPromptTemplate: input.version.userPromptTemplate,
    },
    pricing: input.price,
  };
}

export async function createSkillRun(
  input: CreateSkillRunInput,
): Promise<{ run: RunRow; steps: RunStepRow[]; estimatePoints: number }> {
  const skillSlug = input.skillSlug.trim().toLowerCase();
  if (!skillSlug) throw new PlatformError("INVALID_INPUT", "缺少 skillSlug");
  const inputs = inputObject(input.inputs);
  const idempotencyKey = idempotencyOf(input.idempotencyKey);

  const existing = await findIdempotentRun(input.userId, idempotencyKey);
  if (existing) {
    assertSameRequest(existing, skillSlug, inputs);
    return {
      run: existing,
      steps: await stepsOf(existing.id),
      estimatePoints: existing.estimatePoints,
    };
  }

  const skill = await getSkillBySlug(skillSlug);
  if (!skill) throw new PlatformError("SKILL_NOT_FOUND", "Skill 不存在", 404);
  const active = await getActiveSkillVersion(skill.id);
  if (!active) {
    throw new PlatformError("SKILL_NOT_PUBLISHED", "Skill 尚未发布，不能创建运行", 409);
  }

  validateJsonSchema(active.version.inputSchema, inputs, "inputs");
  const dictionaries = await snapshotDictionaries(
    collectDictionaryRefs([active.version.systemPrompt, active.version.userPromptTemplate]),
  );
  const price = await quoteSkillPrice(active.version, "all");
  const estimatedPoints = prechargeBillingPoints(
    price.points,
    price.dynamicRules,
    new Date(),
  ).points;

  const user = await findUserById(input.userId);
  if (!user) throw new PlatformError("INVALID_INPUT", "用户不存在", 404);
  if (estimatedPoints > user.points) {
    throw new PlatformError(
      "INSUFFICIENT_POINTS",
      `点数不足，本次预计需要 ${estimatedPoints} 点，当前余额 ${user.points} 点`,
      402,
    );
  }

  const manifest = manifestOf({
    skill,
    version: active.version,
    inputs,
    dictionaries,
    price,
  });

  try {
    const created = await db.transaction(async (tx) => {
      const [run] = await tx
        .insert(runs)
        .values({
          userId: input.userId,
          kind: "skill",
          manifestSnapshot: manifest,
          pricingSnapshot: price,
          idempotencyKey,
          status: "queued",
          estimatePoints: estimatedPoints,
          inputs,
        })
        .returning();
      if (!run) throw new Error("创建运行失败");

      const [step] = await tx
        .insert(runSteps)
        .values({
          runId: run.id,
          stepKey: "main",
          orderIndex: 0,
          stepKind: "skill",
          skillId: skill.id,
          skillVersionId: active.version.id,
          status: "pending",
          attempt: 1,
          maxAttempts: active.version.maxAttempts,
          inputSnapshot: inputs,
          priceSnapshot: price,
          estimatedPoints,
          nextRunAt: new Date(),
          ...(input.driver === "worker" ? {} : inlineLeaseFields(run.id)),
        })
        .returning();
      if (!step) throw new Error("创建运行步骤失败");

      return { run, steps: [step] };
    });

    return { ...created, estimatePoints: estimatedPoints };
  } catch (error) {
    if (!isUniqueViolation(error) || !idempotencyKey) throw error;
    const raced = await findIdempotentRun(input.userId, idempotencyKey);
    if (!raced) throw error;
    assertSameRequest(raced, skillSlug, inputs);
    return { run: raced, steps: await stepsOf(raced.id), estimatePoints: raced.estimatePoints };
  }
}

export async function getRunSummary(userId: number, runId: number): Promise<RunSummary> {
  const [run] = await db
    .select()
    .from(runs)
    .where(and(eq(runs.id, runId), eq(runs.userId, userId)))
    .limit(1);
  if (!run) throw new PlatformError("RUN_NOT_FOUND", "运行不存在", 404);

  const manifest = asObject(run.manifestSnapshot);
  const skill = asObject(manifest.skill);
  const steps = await stepsOf(run.id);

  return {
    id: run.id,
    status: run.status,
    kind: run.kind,
    skillSlug: String(skill.slug ?? ""),
    skillVersion: Number(skill.version ?? 0),
    estimatePoints: run.estimatePoints,
    actualPoints: run.actualPoints,
    output: run.output,
    error: run.error,
    steps: steps.map((step) => ({
      id: step.id,
      stepKey: step.stepKey,
      orderIndex: step.orderIndex,
      status: step.status,
      attempt: step.attempt,
      output: step.outputSnapshot,
      error: step.error,
      estimatedPoints: step.estimatedPoints,
      chargedPoints: step.chargedPoints,
      refundedPoints: step.refundedPoints,
    })),
    ledger: await getRunLedger(userId, run.id),
  };
}
