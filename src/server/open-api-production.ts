import { and, desc, eq, sql } from "drizzle-orm";

import { db } from "@/server/db";
import { deliverables, runs, runSteps } from "@/server/db/schema";
import { buildDeliverableArchive } from "@/server/production/deliverables";
import { buildProductBatchArchive } from "@/server/production/product-batch";
import {
  DELIVERABLE_TYPES,
  QA_STATUSES,
  RUN_STATUSES,
  getRun,
  getRunDetail,
  listRuns,
  type DeliverableType,
  type RunStatus,
} from "@/server/runs";
import { createSkillRun } from "@/server/runs/create";
import { createScenarioRun } from "@/server/scenarios/run";

type RunRow = typeof runs.$inferSelect;
type RunStepRow = typeof runSteps.$inferSelect;
type DeliverableRow = typeof deliverables.$inferSelect;

const RUN_STATUS_SET = new Set<string>(RUN_STATUSES);
const DELIVERABLE_TYPE_SET = new Set<string>(DELIVERABLE_TYPES);
const QA_STATUS_SET = new Set<string>(QA_STATUSES);
const DELIVERABLE_STATUSES = ["draft", "ready", "archived"] as const;

function httpError(message: string, status = 400): Error {
  return Object.assign(new Error(message), { status });
}

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

export function parseOpenApiLimit(value: string | number | null | undefined, fallback = 20): number {
  const parsed = Math.floor(Number(value ?? fallback));
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(100, Math.max(1, parsed));
}

export function parseOpenApiOffset(value: string | number | null | undefined): number {
  const parsed = Math.floor(Number(value ?? 0));
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, parsed);
}

export function parseOpenApiId(value: string | number | null | undefined, label = "标识"): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) throw httpError(`${label}不合法`);
  return parsed;
}

export function serializeOpenApiRun(row: RunRow) {
  return {
    id: row.id,
    kind: row.kind,
    recipe_key: row.recipeKey,
    recipe_version: row.recipeVersion,
    product_id: row.productId ?? null,
    project_id: row.projectId ?? null,
    status: row.status,
    idempotency_key: row.idempotencyKey,
    estimate_points: row.estimatePoints,
    actual_points: row.actualPoints,
    actual_cost: Number(row.actualCost ?? 0),
    inputs: row.inputs,
    output: row.output,
    error: row.error,
    started_at: iso(row.startedAt),
    finished_at: iso(row.finishedAt),
    canceled_at: iso(row.canceledAt),
    create_time: row.createTime.toISOString(),
    update_time: row.updateTime.toISOString(),
  };
}

function stepView(row: RunStepRow) {
  return {
    id: row.id,
    step_key: row.stepKey,
    order_index: row.orderIndex,
    step_kind: row.stepKind,
    status: row.status,
    attempt: row.attempt,
    max_attempts: row.maxAttempts,
    output: row.outputSnapshot,
    error_kind: row.errorKind,
    error: row.error,
    estimated_points: row.estimatedPoints,
    charged_points: row.chargedPoints,
    refunded_points: row.refundedPoints,
    started_at: iso(row.startedAt),
    finished_at: iso(row.finishedAt),
    create_time: row.createTime.toISOString(),
  };
}

function deliverableView(row: DeliverableRow, productId: number | null) {
  return {
    id: row.id,
    run_id: row.runId,
    product_id: productId ?? null,
    type: row.type,
    channel: row.channel,
    title: row.title,
    status: row.status,
    qa_status: row.qaStatus,
    qa_report: row.qaReport,
    spec: row.spec,
    assets: row.assets,
    export_url: `/api/open/v1/deliverables/${row.id}/export`,
    source_export_url: row.exportUrl,
    version: row.version,
    meta: row.meta,
    create_time: row.createTime.toISOString(),
    update_time: row.updateTime.toISOString(),
  };
}

export async function listOpenApiRuns(
  userId: number,
  options: {
    status?: string;
    kind?: string;
    productId?: number;
    limit: number;
    offset: number;
  },
) {
  const status = options.status?.trim() || undefined;
  if (status && !RUN_STATUS_SET.has(status)) throw httpError("运行状态不合法");
  const result = await listRuns(userId, {
    status: status as RunStatus | undefined,
    kind: options.kind?.trim() || undefined,
    productId: options.productId,
    limit: options.limit,
    offset: options.offset,
  });
  return {
    items: result.items.map(serializeOpenApiRun),
    total: Number(result.total ?? 0),
    limit: options.limit,
    offset: options.offset,
  };
}

export async function getOpenApiRunDetail(userId: number, runId: number) {
  const detail = await getRunDetail(userId, runId);
  if (!detail) throw httpError("运行不存在", 404);
  const rows = await db
    .select({ deliverable: deliverables, productId: runs.productId })
    .from(deliverables)
    .innerJoin(runs, eq(runs.id, deliverables.runId))
    .where(
      and(
        eq(deliverables.userId, userId),
        eq(runs.userId, userId),
        eq(deliverables.runId, runId),
      ),
    )
    .orderBy(desc(deliverables.id));
  return {
    ...serializeOpenApiRun(detail.run),
    steps: detail.steps.map(stepView),
    deliverables: rows.map((row) => deliverableView(row.deliverable, row.productId)),
  };
}

export async function createOpenApiRun(
  userId: number,
  input: {
    skillSlug?: string;
    scenarioSlug?: string;
    inputs?: unknown;
    idempotencyKey?: string;
  },
) {
  const skillSlug = (input.skillSlug ?? "").trim();
  const scenarioSlug = (input.scenarioSlug ?? "").trim();
  if (!skillSlug && !scenarioSlug) throw httpError("缺少 skill_slug 或 scenario_slug");
  if (skillSlug && scenarioSlug) throw httpError("skill_slug 与 scenario_slug 只能二选一");

  const inputs = input.inputs ?? {};
  if (!inputs || typeof inputs !== "object" || Array.isArray(inputs)) {
    throw httpError("inputs 必须是 JSON 对象");
  }
  const idempotencyKey = (input.idempotencyKey ?? "").trim();
  if (idempotencyKey.length > 64) throw httpError("幂等键不能超过 64 个字符");

  const created = scenarioSlug
    ? await createScenarioRun({
        userId,
        scenarioSlug,
        inputs: inputs as Record<string, unknown>,
        idempotencyKey,
        source: "openapi",
        driver: "worker",
      })
    : await createSkillRun({
        userId,
        skillSlug,
        inputs: inputs as Record<string, unknown>,
        idempotencyKey,
        driver: "worker",
      });
  return getOpenApiRunDetail(userId, created.run.id);
}

function deliverableFilters(
  userId: number,
  filters: {
    runId?: number;
    productId?: number;
    type?: string;
    channel?: string;
    status?: string;
    qaStatus?: string;
  },
) {
  const conditions = [eq(deliverables.userId, userId), eq(runs.userId, userId)];
  if (filters.runId) conditions.push(eq(deliverables.runId, filters.runId));
  if (filters.productId) conditions.push(eq(runs.productId, filters.productId));
  if (filters.type) {
    if (!DELIVERABLE_TYPE_SET.has(filters.type)) throw httpError("成品类型不合法");
    conditions.push(eq(deliverables.type, filters.type));
  }
  if (filters.channel) conditions.push(eq(deliverables.channel, filters.channel.slice(0, 32)));
  if (filters.status) {
    if (!(DELIVERABLE_STATUSES as readonly string[]).includes(filters.status)) {
      throw httpError("成品状态不合法");
    }
    conditions.push(eq(deliverables.status, filters.status));
  }
  if (filters.qaStatus) {
    if (!QA_STATUS_SET.has(filters.qaStatus)) throw httpError("质检状态不合法");
    conditions.push(eq(deliverables.qaStatus, filters.qaStatus));
  }
  return and(...conditions);
}

export async function listOpenApiDeliverables(
  userId: number,
  filters: {
    runId?: number;
    productId?: number;
    type?: string;
    channel?: string;
    status?: string;
    qaStatus?: string;
    limit: number;
    offset: number;
  },
) {
  const where = deliverableFilters(userId, filters);
  const [rows, totals] = await Promise.all([
    db
      .select({ deliverable: deliverables, productId: runs.productId })
      .from(deliverables)
      .innerJoin(runs, eq(runs.id, deliverables.runId))
      .where(where)
      .orderBy(desc(deliverables.createTime), desc(deliverables.id))
      .limit(filters.limit)
      .offset(filters.offset),
    db
      .select({ value: sql<number>`count(*)::int` })
      .from(deliverables)
      .innerJoin(runs, eq(runs.id, deliverables.runId))
      .where(where),
  ]);
  return {
    items: rows.map((row) => deliverableView(row.deliverable, row.productId)),
    total: Number(totals[0]?.value ?? 0),
    limit: filters.limit,
    offset: filters.offset,
  };
}

async function ownedDeliverable(userId: number, id: number) {
  const [row] = await db
    .select({ deliverable: deliverables, productId: runs.productId })
    .from(deliverables)
    .innerJoin(runs, eq(runs.id, deliverables.runId))
    .where(
      and(
        eq(deliverables.id, id),
        eq(deliverables.userId, userId),
        eq(runs.userId, userId),
      ),
    )
    .limit(1);
  if (!row) throw httpError("成品不存在", 404);
  return row;
}

export async function getOpenApiDeliverable(userId: number, id: number) {
  const row = await ownedDeliverable(userId, id);
  return deliverableView(row.deliverable, row.productId);
}

export async function exportOpenApiDeliverable(userId: number, id: number) {
  const row = await ownedDeliverable(userId, id);
  if (!row.productId) throw httpError("成品未关联商品，无法导出成品包");
  const archive = await buildDeliverableArchive(
    userId,
    row.productId,
    row.deliverable.runId,
    row.deliverable.type as DeliverableType,
  );
  return archive;
}

export async function exportOpenApiRun(userId: number, runId: number) {
  const run = await getRun(userId, runId);
  if (!run) throw httpError("运行不存在", 404);
  if (run.kind === "batch" || run.recipeKey === "products:batch") {
    return buildProductBatchArchive(userId, runId);
  }
  const [row] = await db
    .select()
    .from(deliverables)
    .where(and(eq(deliverables.userId, userId), eq(deliverables.runId, runId)))
    .orderBy(desc(deliverables.id))
    .limit(1);
  if (!row) throw httpError("该运行还没有可导出的成品", 404);
  if (!run.productId) throw httpError("运行未关联商品，无法导出成品包");
  return buildDeliverableArchive(userId, run.productId, runId, row.type as DeliverableType);
}
