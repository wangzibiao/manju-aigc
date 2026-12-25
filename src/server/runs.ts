import { and, asc, desc, eq, sql } from "drizzle-orm";

import { db } from "@/server/db";
import { deliverables, modelCalls, runs, runSteps } from "@/server/db/schema";

export const RUN_STATUSES = ["queued", "running", "succeeded", "failed", "canceled"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const DELIVERABLE_TYPES = ["image_set", "detail_page", "video", "article", "copy_pack"] as const;
export type DeliverableType = (typeof DELIVERABLE_TYPES)[number];

export const QA_STATUSES = ["pending", "passed", "failed", "waived"] as const;
export type QaStatus = (typeof QA_STATUSES)[number];

const RUN_STATUS_SET = new Set<string>(RUN_STATUSES);
const DELIVERABLE_TYPE_SET = new Set<string>(DELIVERABLE_TYPES);
const QA_STATUS_SET = new Set<string>(QA_STATUSES);

type RunRow = typeof runs.$inferSelect;
type DeliverableRow = typeof deliverables.$inferSelect;
type ModelCallRow = typeof modelCalls.$inferSelect;

export type CreateRunInput = {
  userId: number;
  kind?: string;
  recipeKey?: string;
  recipeVersion?: string;
  productId?: number | null;
  projectId?: number | null;
  estimatePoints?: number;
  inputs?: Record<string, unknown>;
};

export type RunListOptions = {
  status?: RunStatus;
  kind?: string;
  projectId?: number;
  productId?: number;
  limit?: number;
  offset?: number;
};

export type FinishRunInput = {
  status: "succeeded" | "failed" | "canceled";
  actualPoints?: number;
  actualCost?: number | string;
  output?: Record<string, unknown>;
  error?: string;
};

export type CreateDeliverableInput = {
  userId: number;
  runId: number;
  type: DeliverableType;
  channel?: string;
  title?: string;
  spec?: Record<string, unknown>;
  assets?: unknown[];
  status?: "draft" | "ready" | "archived";
  meta?: Record<string, unknown>;
};

export type DeliverableListOptions = {
  runId?: number;
  type?: DeliverableType;
  limit?: number;
  offset?: number;
};

export type UpdateDeliverableQaInput = {
  qaStatus: QaStatus;
  qaReport?: Record<string, unknown>;
  exportUrl?: string;
};

export type RecordModelCallInput = {
  userId: number;
  runId?: number | null;
  stepKey?: string;
  capability?: string;
  provider: string;
  model: string;
  status?: "succeeded" | "failed";
  units?: number;
  unitLabel?: string;
  rawCost?: number | string;
  latencyMs?: number;
  requestHash?: string;
  error?: string;
  meta?: Record<string, unknown>;
};

export type ModelCallListOptions = {
  runId?: number;
  limit?: number;
  offset?: number;
};

function text(value: string | undefined, max: number): string {
  return (value ?? "").trim().slice(0, max);
}

function nonNegativeInt(value: number | undefined): number {
  if (!Number.isFinite(value ?? 0) || (value ?? 0) < 0) return 0;
  return Math.floor(value ?? 0);
}

function cost(value: number | string | undefined): string {
  const parsed = Number(value ?? 0);
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error("成本必须是非负数字");
  return parsed.toFixed(6);
}

function limit(value: number | undefined, fallback = 20, max = 100): number {
  const parsed = Math.floor(Number(value ?? fallback));
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(1, parsed));
}

function offset(value: number | undefined): number {
  const parsed = Math.floor(Number(value ?? 0));
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, parsed);
}

async function ownedRun(userId: number, runId: number): Promise<RunRow> {
  const [row] = await db
    .select()
    .from(runs)
    .where(and(eq(runs.id, runId), eq(runs.userId, userId)))
    .limit(1);
  if (!row) throw new Error("运行不存在");
  return row;
}

export async function createRun(input: CreateRunInput): Promise<RunRow> {
  const [row] = await db
    .insert(runs)
    .values({
      userId: input.userId,
      kind: text(input.kind ?? "tool", 32) || "tool",
      recipeKey: text(input.recipeKey, 64),
      recipeVersion: text(input.recipeVersion, 32),
      productId: input.productId ?? null,
      projectId: input.projectId ?? null,
      estimatePoints: nonNegativeInt(input.estimatePoints),
      inputs: input.inputs ?? {},
    })
    .returning();
  return row;
}

export async function startRun(userId: number, runId: number): Promise<RunRow> {
  const now = new Date();
  const [row] = await db
    .update(runs)
    .set({ status: "running", startedAt: now, updateTime: now })
    .where(and(eq(runs.id, runId), eq(runs.userId, userId)))
    .returning();
  if (!row) throw new Error("运行不存在");
  return row;
}

export async function finishRun(
  userId: number,
  runId: number,
  input: FinishRunInput,
): Promise<RunRow> {
  const now = new Date();
  const [row] = await db
    .update(runs)
    .set({
      status: input.status,
      actualPoints: nonNegativeInt(input.actualPoints),
      actualCost: cost(input.actualCost),
      output: input.output ?? {},
      error: text(input.error, 4_000),
      finishedAt: now,
      updateTime: now,
    })
    .where(and(eq(runs.id, runId), eq(runs.userId, userId)))
    .returning();
  if (!row) throw new Error("运行不存在");
  return row;
}

export async function getRun(userId: number, runId: number): Promise<RunRow | null> {
  const [row] = await db
    .select()
    .from(runs)
    .where(and(eq(runs.id, runId), eq(runs.userId, userId)))
    .limit(1);
  return row ?? null;
}

export type RunStepRow = typeof runSteps.$inferSelect;

export async function getRunDetail(
  userId: number,
  runId: number,
): Promise<{ run: RunRow; steps: RunStepRow[] } | null> {
  const run = await getRun(userId, runId);
  if (!run) return null;
  const steps = await db
    .select()
    .from(runSteps)
    .where(eq(runSteps.runId, run.id))
    .orderBy(asc(runSteps.orderIndex), asc(runSteps.id));
  return { run, steps };
}

export async function listRuns(
  userId: number,
  options: RunListOptions = {},
): Promise<{ items: RunRow[]; total: number }> {
  if (options.status && !RUN_STATUS_SET.has(options.status)) throw new Error("运行状态不合法");
  const conditions = [eq(runs.userId, userId)];
  if (options.status) conditions.push(eq(runs.status, options.status));
  if (options.kind) conditions.push(eq(runs.kind, text(options.kind, 32)));
  if (options.projectId) conditions.push(eq(runs.projectId, options.projectId));
  if (options.productId) conditions.push(eq(runs.productId, options.productId));

  const [items, totals] = await Promise.all([
    db
      .select()
      .from(runs)
      .where(and(...conditions))
      .orderBy(desc(runs.createTime))
      .limit(limit(options.limit))
      .offset(offset(options.offset)),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(runs)
      .where(and(...conditions)),
  ]);
  return { items, total: totals[0]?.total ?? 0 };
}

export async function createDeliverable(input: CreateDeliverableInput): Promise<DeliverableRow> {
  if (!DELIVERABLE_TYPE_SET.has(input.type)) throw new Error("成品类型不合法");
  await ownedRun(input.userId, input.runId);
  const [row] = await db
    .insert(deliverables)
    .values({
      userId: input.userId,
      runId: input.runId,
      type: input.type,
      channel: text(input.channel, 32),
      title: text(input.title, 255),
      spec: input.spec ?? {},
      assets: input.assets ?? [],
      status: input.status ?? "draft",
      meta: input.meta ?? {},
    })
    .returning();
  return row;
}

export async function updateDeliverableQa(
  userId: number,
  deliverableId: number,
  input: UpdateDeliverableQaInput,
): Promise<DeliverableRow> {
  if (!QA_STATUS_SET.has(input.qaStatus)) throw new Error("质检状态不合法");
  const patch: Partial<typeof deliverables.$inferInsert> = {
    qaStatus: input.qaStatus,
    updateTime: new Date(),
  };
  if (input.qaReport !== undefined) patch.qaReport = input.qaReport;
  if (input.exportUrl !== undefined) patch.exportUrl = input.exportUrl.trim();

  const [row] = await db
    .update(deliverables)
    .set(patch)
    .where(and(eq(deliverables.id, deliverableId), eq(deliverables.userId, userId)))
    .returning();
  if (!row) throw new Error("成品不存在");
  return row;
}

export async function listDeliverables(
  userId: number,
  options: DeliverableListOptions = {},
): Promise<DeliverableRow[]> {
  if (options.type && !DELIVERABLE_TYPE_SET.has(options.type)) throw new Error("成品类型不合法");
  const conditions = [eq(deliverables.userId, userId)];
  if (options.runId) conditions.push(eq(deliverables.runId, options.runId));
  if (options.type) conditions.push(eq(deliverables.type, options.type));
  return db
    .select()
    .from(deliverables)
    .where(and(...conditions))
    .orderBy(desc(deliverables.createTime))
    .limit(limit(options.limit))
    .offset(offset(options.offset));
}

export async function recordModelCall(input: RecordModelCallInput): Promise<ModelCallRow> {
  if (input.runId) await ownedRun(input.userId, input.runId);
  const [row] = await db
    .insert(modelCalls)
    .values({
      userId: input.userId,
      runId: input.runId ?? null,
      stepKey: text(input.stepKey, 64),
      capability: text(input.capability, 64),
      provider: text(input.provider, 64),
      model: text(input.model, 128),
      status: input.status ?? "succeeded",
      units: nonNegativeInt(input.units),
      unitLabel: text(input.unitLabel, 16),
      rawCost: cost(input.rawCost),
      latencyMs: nonNegativeInt(input.latencyMs),
      requestHash: text(input.requestHash, 64),
      error: text(input.error, 4_000),
      meta: input.meta ?? {},
    })
    .returning();
  return row;
}

export async function listModelCalls(
  userId: number,
  options: ModelCallListOptions = {},
): Promise<ModelCallRow[]> {
  const conditions = [eq(modelCalls.userId, userId)];
  if (options.runId) conditions.push(eq(modelCalls.runId, options.runId));
  return db
    .select()
    .from(modelCalls)
    .where(and(...conditions))
    .orderBy(desc(modelCalls.createTime))
    .limit(limit(options.limit))
    .offset(offset(options.offset));
}
