import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";

import { vendorLabelForProvider } from "@/lib/provider-labels";
import { db } from "@/server/db";
import { modelCalls, pointLogs, runSteps, runs, scenarios, users } from "@/server/db/schema";
import { PlatformError } from "@/server/platform-error";
import { cancelRun } from "@/server/runs/cancel";
import { retryRunStep } from "@/server/runs/retry";
import { taskChannelsByIds } from "@/server/user-store";

const SCAN_LIMIT = 500;
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
/** 排队/执行中超过该时长仍未更新，视为疑似卡住。 */
const STUCK_RUN_MS = 45 * 60_000;
/** 异步步骤等待超过该时长，视为异步超时风险。 */
const ASYNC_TIMEOUT_MS = 30 * 60_000;
const COST_EPSILON = 0.000001;

export const RUN_ANOMALY_LABELS: Record<string, string> = {
  failed: "运行失败",
  stuck: "疑似卡住",
  async_timeout: "异步超时",
  points_mismatch: "点数不平",
  cost_mismatch: "成本不平",
  billing_unconfigured: "计费未配置",
  refund_missing: "失败未退款",
};

export type AdminRunAnomaly = keyof typeof RUN_ANOMALY_LABELS;

function callChannelMeta(call: typeof modelCalls.$inferSelect) {
  const meta = (call.meta ?? {}) as Record<string, unknown>;
  return {
    api_config_id: typeof meta.api_config_id === "number" ? meta.api_config_id : null,
    api_config_name: typeof meta.api_config_name === "string" ? meta.api_config_name : "",
    api_vendor:
      typeof meta.api_vendor === "string" && meta.api_vendor
        ? meta.api_vendor
        : vendorLabelForProvider(call.provider),
  };
}

export type AdminRunFilters = {
  status?: string;
  userId?: number;
  scenarioId?: number;
  from?: Date;
  to?: Date;
  anomalyOnly?: boolean;
  page?: number;
  pageSize?: number;
};

type JsonObject = Record<string, unknown>;

type StepLite = {
  id: number;
  runId: number;
  stepKey: string;
  orderIndex: number;
  status: string;
  attempt: number;
  chargedPoints: number;
  refundedPoints: number;
  priceSnapshot: unknown;
  errorKind: string;
  startedAt: Date | null;
  updateTime: Date;
};

type LogLite = {
  runId: number | null;
  runStepId: number | null;
  entryType: string;
  points: number;
  idempotencyKey: string;
  createTime: Date;
};

type CallLite = {
  runId: number | null;
  rawCost: string;
  status: string;
};

function asObject(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

function toNum(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

function secondsBetween(start: Date | null, end: Date | null): number | null {
  if (!start || !end) return null;
  return Math.max(0, Math.round((end.getTime() - start.getTime()) / 1000));
}

function stepChargeKey(stepId: number, attempt: number): string {
  return `run-step-${stepId}-a${attempt}-charge`;
}

function stepRefundKey(stepId: number, attempt: number): string {
  return `run-step-${stepId}-a${attempt}-refund`;
}

/** 错误分类：把 PlatformError code 与常见文案收敛为看板可筛选的口径。 */
export function classifyRunError(errorKind: string, message: string): string {
  const kind = errorKind.toUpperCase();
  if (kind.includes("BILLING")) return "billing";
  if (kind.includes("INSUFFICIENT_POINTS")) return "balance";
  if (kind.includes("TIMEOUT") || kind.includes("DEADLINE") || kind.includes("EXPIRED")) return "timeout";
  if (kind.includes("INVALID") || kind.includes("SCHEMA") || kind.includes("VALIDATION")) return "input";
  if (/超时|timeout|deadline|expired/i.test(message)) return "timeout";
  if (/provider|upstream|network|http|5\d\d|接口/i.test(`${kind} ${message}`)) return "provider";
  return "execution";
}

type RunLedger = {
  charged: number;
  refunded: number;
  net: number;
};

function ledgerOf(logs: LogLite[]): RunLedger {
  let charged = 0;
  let refunded = 0;
  for (const log of logs) {
    if (log.entryType === "charge") charged += Math.abs(log.points);
    else if (log.entryType === "refund") refunded += Math.abs(log.points);
  }
  return { charged, refunded, net: charged - refunded };
}

function stepLedgerOf(step: StepLite, logs: LogLite[]) {
  const chargeKey = stepChargeKey(step.id, step.attempt);
  const refundKey = stepRefundKey(step.id, step.attempt);
  let charged = 0;
  let refunded = 0;
  for (const log of logs) {
    if (log.idempotencyKey === chargeKey) charged += Math.abs(log.points);
    else if (log.idempotencyKey === refundKey) refunded += Math.abs(log.points);
  }
  const expected = step.chargedPoints - step.refundedPoints;
  const ledgerNet = charged - refunded;
  return { charged, refunded, ledgerNet, expected, ok: ledgerNet === expected };
}

function anomaliesOf(input: {
  run: {
    status: string;
    actualPoints: number;
    actualCost: string;
    updateTime: Date;
  };
  steps: StepLite[];
  calls: CallLite[];
  runLedger: RunLedger;
  stepLedgers: Array<{ ok: boolean }>;
  now: Date;
}): AdminRunAnomaly[] {
  const flags = new Set<AdminRunAnomaly>();
  const { run, steps, calls } = input;

  if (run.status === "failed") flags.add("failed");

  if (
    (run.status === "queued" || run.status === "running") &&
    input.now.getTime() - run.updateTime.getTime() > STUCK_RUN_MS
  ) {
    flags.add("stuck");
  }

  if (
    steps.some(
      (step) =>
        step.status === "waiting_async" &&
        input.now.getTime() - step.updateTime.getTime() > ASYNC_TIMEOUT_MS,
    )
  ) {
    flags.add("async_timeout");
  }

  if (run.actualPoints !== input.runLedger.net || input.stepLedgers.some((item) => !item.ok)) {
    flags.add("points_mismatch");
  }

  const modelCost = round6(calls.reduce((sum, call) => sum + toNum(call.rawCost), 0));
  if (Math.abs(toNum(run.actualCost) - modelCost) > COST_EPSILON) {
    flags.add("cost_mismatch");
  }

  if (steps.some((step) => asObject(step.priceSnapshot).configured === false)) {
    flags.add("billing_unconfigured");
  }

  if (steps.some((step) => step.status === "failed" && step.chargedPoints > 0 && step.refundedPoints === 0)) {
    flags.add("refund_missing");
  }

  return [...flags];
}

function indexSteps(steps: StepLite[]): Map<number, StepLite[]> {
  const map = new Map<number, StepLite[]>();
  for (const step of steps) {
    const list = map.get(step.runId) ?? [];
    list.push(step);
    map.set(step.runId, list);
  }
  return map;
}

function indexLogs(logs: LogLite[]): Map<number, LogLite[]> {
  const map = new Map<number, LogLite[]>();
  for (const log of logs) {
    if (log.runId === null) continue;
    const list = map.get(log.runId) ?? [];
    list.push(log);
    map.set(log.runId, list);
  }
  return map;
}

function indexCalls(calls: CallLite[]): Map<number, CallLite[]> {
  const map = new Map<number, CallLite[]>();
  for (const call of calls) {
    if (call.runId === null) continue;
    const list = map.get(call.runId) ?? [];
    list.push(call);
    map.set(call.runId, list);
  }
  return map;
}

async function loadSteps(runIds: number[]): Promise<StepLite[]> {
  if (!runIds.length) return [];
  return db
    .select({
      id: runSteps.id,
      runId: runSteps.runId,
      stepKey: runSteps.stepKey,
      orderIndex: runSteps.orderIndex,
      status: runSteps.status,
      attempt: runSteps.attempt,
      chargedPoints: runSteps.chargedPoints,
      refundedPoints: runSteps.refundedPoints,
      priceSnapshot: runSteps.priceSnapshot,
      errorKind: runSteps.errorKind,
      startedAt: runSteps.startedAt,
      updateTime: runSteps.updateTime,
    })
    .from(runSteps)
    .where(inArray(runSteps.runId, runIds))
    .orderBy(asc(runSteps.runId), asc(runSteps.orderIndex), asc(runSteps.id));
}

async function loadLogs(runIds: number[]): Promise<LogLite[]> {
  if (!runIds.length) return [];
  return db
    .select({
      runId: pointLogs.runId,
      runStepId: pointLogs.runStepId,
      entryType: pointLogs.entryType,
      points: pointLogs.points,
      idempotencyKey: pointLogs.idempotencyKey,
      createTime: pointLogs.createTime,
    })
    .from(pointLogs)
    .where(inArray(pointLogs.runId, runIds))
    .orderBy(asc(pointLogs.id));
}

async function loadCalls(runIds: number[]): Promise<CallLite[]> {
  if (!runIds.length) return [];
  return db
    .select({ runId: modelCalls.runId, rawCost: modelCalls.rawCost, status: modelCalls.status })
    .from(modelCalls)
    .where(inArray(modelCalls.runId, runIds));
}

export type AdminRunListItem = {
  id: number;
  userId: number;
  userLabel: string;
  scenarioId: number | null;
  scenarioSlug: string;
  scenarioTitle: string;
  service: string;
  kind: string;
  status: string;
  estimatePoints: number;
  actualPoints: number;
  actualCost: string;
  modelCost: number;
  errorKind: string;
  error: string;
  createTime: string;
  startedAt: string | null;
  finishedAt: string | null;
  durationSec: number | null;
  stepTotal: number;
  stepSucceeded: number;
  stepFailed: number;
  stepWaiting: number;
  anomalies: AdminRunAnomaly[];
};

export type AdminRunMetrics = {
  scannedRuns: number;
  truncated: boolean;
  totalRuns: number;
  settledRuns: number;
  succeededRuns: number;
  failedRuns: number;
  canceledRuns: number;
  activeRuns: number;
  successRate: number | null;
  avgDurationSec: number | null;
  avgActualPoints: number | null;
  stepTotal: number;
  stepSucceeded: number;
  stepFailed: number;
  stepSuccessRate: number | null;
  asyncTimeoutSteps: number;
  recoveredSteps: number;
  pointsCharged: number;
  pointsRefunded: number;
  refundRate: number | null;
  billingMissingSteps: number;
  billingMissingRate: number | null;
  flaggedRuns: number;
};

export type AdminRunListResult = {
  items: AdminRunListItem[];
  total: number;
  page: number;
  pageSize: number;
  metrics: AdminRunMetrics;
};

function pageOf(value: number | undefined): number {
  return Math.max(1, Math.round(value ?? 1));
}

function pageSizeOf(value: number | undefined): number {
  return Math.min(MAX_PAGE_SIZE, Math.max(1, Math.round(value ?? DEFAULT_PAGE_SIZE)));
}

export async function listAdminRuns(filters: AdminRunFilters = {}): Promise<AdminRunListResult> {
  const page = pageOf(filters.page);
  const pageSize = pageSizeOf(filters.pageSize);
  const conditions = [
    filters.status ? eq(runs.status, filters.status) : undefined,
    filters.userId ? eq(runs.userId, filters.userId) : undefined,
    filters.scenarioId ? eq(runs.scenarioId, filters.scenarioId) : undefined,
    filters.from ? gte(runs.createTime, filters.from) : undefined,
    filters.to ? lte(runs.createTime, filters.to) : undefined,
  ].filter((item): item is NonNullable<typeof item> => Boolean(item));
  const where = conditions.length ? and(...conditions) : undefined;

  const [rows, countRows] = await Promise.all([
    db
      .select({
        id: runs.id,
        userId: runs.userId,
        kind: runs.kind,
        recipeKey: runs.recipeKey,
        scenarioId: runs.scenarioId,
        status: runs.status,
        estimatePoints: runs.estimatePoints,
        actualPoints: runs.actualPoints,
        actualCost: runs.actualCost,
        error: runs.error,
        createTime: runs.createTime,
        startedAt: runs.startedAt,
        finishedAt: runs.finishedAt,
        updateTime: runs.updateTime,
        nickname: users.nickname,
        username: users.username,
        scenarioTitle: scenarios.title,
        scenarioSlug: scenarios.slug,
      })
      .from(runs)
      .leftJoin(users, eq(users.id, runs.userId))
      .leftJoin(scenarios, eq(scenarios.id, runs.scenarioId))
      .where(where)
      .orderBy(desc(runs.createTime), desc(runs.id))
      .limit(SCAN_LIMIT),
    db.select({ value: sql<number>`count(*)::int` }).from(runs).where(where),
  ]);

  const totalRuns = Number(countRows[0]?.value ?? 0);
  const runIds = rows.map((row) => row.id);
  const [steps, logs, calls] = await Promise.all([
    loadSteps(runIds),
    loadLogs(runIds),
    loadCalls(runIds),
  ]);
  const stepsByRun = indexSteps(steps);
  const logsByRun = indexLogs(logs);
  const callsByRun = indexCalls(calls);
  const now = new Date();

  const items: AdminRunListItem[] = rows.map((row) => {
    const runStepsOf = stepsByRun.get(row.id) ?? [];
    const logsOf = logsByRun.get(row.id) ?? [];
    const callsOf = callsByRun.get(row.id) ?? [];
    const runLedger = ledgerOf(logsOf);
    const stepLedgers = runStepsOf.map((step) => stepLedgerOf(step, logsOf));
    const failedStep = runStepsOf.find((step) => step.status === "failed");
    const anomalies = anomaliesOf({
      run: row,
      steps: runStepsOf,
      calls: callsOf,
      runLedger,
      stepLedgers,
      now,
    });
    return {
      id: row.id,
      userId: row.userId,
      userLabel: row.nickname || row.username || String(row.userId),
      scenarioId: row.scenarioId,
      scenarioSlug: row.scenarioSlug ?? "",
      scenarioTitle: row.scenarioTitle ?? "",
      service: row.scenarioTitle || row.recipeKey || row.kind,
      kind: row.kind,
      status: row.status,
      estimatePoints: row.estimatePoints,
      actualPoints: row.actualPoints,
      actualCost: row.actualCost,
      modelCost: round6(callsOf.reduce((sum, call) => sum + toNum(call.rawCost), 0)),
      errorKind: failedStep ? classifyRunError(failedStep.errorKind, row.error) : "",
      error: row.error,
      createTime: row.createTime.toISOString(),
      startedAt: iso(row.startedAt),
      finishedAt: iso(row.finishedAt),
      durationSec: secondsBetween(row.startedAt, row.finishedAt),
      stepTotal: runStepsOf.length,
      stepSucceeded: runStepsOf.filter((step) => step.status === "succeeded").length,
      stepFailed: runStepsOf.filter((step) => step.status === "failed").length,
      stepWaiting: runStepsOf.filter((step) => step.status === "waiting_async").length,
      anomalies,
    };
  });

  const settled = items.filter((item) => ["succeeded", "failed", "canceled"].includes(item.status));
  const succeeded = items.filter((item) => item.status === "succeeded");
  const durations = settled
    .map((item) => item.durationSec)
    .filter((value): value is number => value !== null);
  const stepTotal = items.reduce((sum, item) => sum + item.stepTotal, 0);
  const stepSucceeded = items.reduce((sum, item) => sum + item.stepSucceeded, 0);
  const stepFailed = items.reduce((sum, item) => sum + item.stepFailed, 0);
  const pointsCharged = steps.reduce((sum, step) => sum + step.chargedPoints, 0);
  const pointsRefunded = steps.reduce((sum, step) => sum + step.refundedPoints, 0);
  const billingMissingSteps = steps.filter(
    (step) => asObject(step.priceSnapshot).configured === false,
  ).length;
  const asyncTimeoutSteps = steps.filter(
    (step) =>
      step.status === "waiting_async" &&
      now.getTime() - step.updateTime.getTime() > ASYNC_TIMEOUT_MS,
  ).length;
  const recoveredSteps = steps.filter(
    (step) => step.status === "succeeded" && step.attempt > 1,
  ).length;

  const metrics: AdminRunMetrics = {
    scannedRuns: items.length,
    truncated: totalRuns > items.length,
    totalRuns,
    settledRuns: settled.length,
    succeededRuns: succeeded.length,
    failedRuns: items.filter((item) => item.status === "failed").length,
    canceledRuns: items.filter((item) => item.status === "canceled").length,
    activeRuns: items.filter((item) => item.status === "queued" || item.status === "running").length,
    successRate: settled.length ? round6(succeeded.length / settled.length) : null,
    avgDurationSec: durations.length
      ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length)
      : null,
    avgActualPoints: succeeded.length
      ? Math.round(
          succeeded.reduce((sum, item) => sum + item.actualPoints, 0) / succeeded.length,
        )
      : null,
    stepTotal,
    stepSucceeded,
    stepFailed,
    stepSuccessRate: stepTotal ? round6(stepSucceeded / stepTotal) : null,
    asyncTimeoutSteps,
    recoveredSteps,
    pointsCharged,
    pointsRefunded,
    refundRate: pointsCharged ? round6(pointsRefunded / pointsCharged) : null,
    billingMissingSteps,
    billingMissingRate: stepTotal ? round6(billingMissingSteps / stepTotal) : null,
    flaggedRuns: items.filter((item) => item.anomalies.length > 0).length,
  };

  const filtered = filters.anomalyOnly
    ? items.filter((item) => item.anomalies.length > 0)
    : items;
  const total = filters.anomalyOnly ? filtered.length : totalRuns;
  const offset = (page - 1) * pageSize;

  return {
    items: filtered.slice(offset, offset + pageSize),
    total,
    page,
    pageSize,
    metrics,
  };
}

export type AdminRunDetail = {
  run: {
    id: number;
    userId: number;
    userLabel: string;
    username: string;
    kind: string;
    recipeKey: string;
    scenarioId: number | null;
    scenarioSlug: string;
    scenarioTitle: string;
    status: string;
    estimatePoints: number;
    actualPoints: number;
    actualCost: string;
    error: string;
    errorKind: string;
    inputs: unknown;
    output: unknown;
    manifestSnapshot: unknown;
    pricingSnapshot: unknown;
    idempotencyKey: string;
    createTime: string;
    startedAt: string | null;
    finishedAt: string | null;
    canceledAt: string | null;
    durationSec: number | null;
  };
  steps: Array<{
    id: number;
    stepKey: string;
    orderIndex: number;
    status: string;
    attempt: number;
    maxAttempts: number;
    skillId: number | null;
    skillVersionId: number | null;
    aiTaskId: number | null;
    estimatedPoints: number;
    chargedPoints: number;
    refundedPoints: number;
    errorKind: string;
    error: string;
    promptSnapshot: string;
    inputSnapshot: unknown;
    outputSnapshot: unknown;
    priceSnapshot: unknown;
    startedAt: string | null;
    finishedAt: string | null;
    durationSec: number | null;
    ledger: { charged: number; refunded: number; ledgerNet: number; expected: number; ok: boolean };
    modelCalls: Array<{
      id: number;
      capability: string;
      provider: string;
      api_config_id: number | null;
      api_config_name: string;
      api_vendor: string;
      model: string;
      status: string;
      units: number;
      unitLabel: string;
      rawCost: string;
      latencyMs: number;
      error: string;
      createTime: string;
    }>;
  }>;
  modelCalls: Array<{
    id: number;
    runStepId: number | null;
    stepKey: string;
    capability: string;
    provider: string;
    api_config_id: number | null;
    api_config_name: string;
    api_vendor: string;
    model: string;
    status: string;
    units: number;
    unitLabel: string;
    rawCost: string;
    latencyMs: number;
    error: string;
    createTime: string;
  }>;
  costSummary: {
    calls: number;
    failedCalls: number;
    costCents: number;
    byCapability: Array<{ capability: string; calls: number; costCents: number }>;
  };
  pointLogs: Array<{
    id: number;
    runStepId: number | null;
    scene: string;
    entryType: string;
    points: number;
    balance: number;
    remark: string;
    idempotencyKey: string;
    createTime: string;
    api_config_id?: number | null;
    api_config_name?: string;
    api_vendor?: string;
  }>;
  reconciliation: {
    actualPoints: number;
    ledgerCharged: number;
    ledgerRefunded: number;
    ledgerNet: number;
    pointsOk: boolean;
    actualCost: string;
    modelCost: number;
    costOk: boolean;
  };
  anomalies: AdminRunAnomaly[];
};

export async function getAdminRunDetail(runId: number): Promise<AdminRunDetail> {
  const [row] = await db
    .select({
      run: runs,
      nickname: users.nickname,
      username: users.username,
      scenarioTitle: scenarios.title,
      scenarioSlug: scenarios.slug,
    })
    .from(runs)
    .leftJoin(users, eq(users.id, runs.userId))
    .leftJoin(scenarios, eq(scenarios.id, runs.scenarioId))
    .where(eq(runs.id, runId))
    .limit(1);
  if (!row) throw new PlatformError("RUN_NOT_FOUND", "运行不存在", 404);
  const run = row.run;

  const [stepRows, logRows, callRows] = await Promise.all([
    db.select().from(runSteps).where(eq(runSteps.runId, runId)).orderBy(asc(runSteps.orderIndex), asc(runSteps.id)),
    db
      .select()
      .from(pointLogs)
      .where(eq(pointLogs.runId, runId))
      .orderBy(asc(pointLogs.id)),
    db.select().from(modelCalls).where(eq(modelCalls.runId, runId)).orderBy(asc(modelCalls.id)),
  ]);
  const logChannelMap = await taskChannelsByIds(
    logRows.filter((log) => log.refType === "ai_task").map((log) => Number(log.refId)),
  );

  const logs: LogLite[] = logRows.map((log) => ({
    runId: log.runId,
    runStepId: log.runStepId,
    entryType: log.entryType,
    points: log.points,
    idempotencyKey: log.idempotencyKey,
    createTime: log.createTime,
  }));
  const calls: CallLite[] = callRows.map((call) => ({
    runId: call.runId,
    rawCost: call.rawCost,
    status: call.status,
  }));
  const steps: StepLite[] = stepRows.map((step) => ({
    id: step.id,
    runId: step.runId,
    stepKey: step.stepKey,
    orderIndex: step.orderIndex,
    status: step.status,
    attempt: step.attempt,
    chargedPoints: step.chargedPoints,
    refundedPoints: step.refundedPoints,
    priceSnapshot: step.priceSnapshot,
    errorKind: step.errorKind,
    startedAt: step.startedAt,
    updateTime: step.updateTime,
  }));

  const runLedger = ledgerOf(logs);
  const stepLedgers = steps.map((step) => stepLedgerOf(step, logs));
  const failedStep = steps.find((step) => step.status === "failed");
  const modelCost = round6(calls.reduce((sum, call) => sum + toNum(call.rawCost), 0));
  const capabilityMap = new Map<string, { calls: number; costCents: number }>();
  callRows.forEach((call) => {
    const key = call.capability || "unknown";
    const item = capabilityMap.get(key) ?? { calls: 0, costCents: 0 };
    item.calls += 1;
    item.costCents += Math.round(toNum(call.rawCost) * 100);
    capabilityMap.set(key, item);
  });
  const costSummary = {
    calls: callRows.length,
    failedCalls: callRows.filter((call) => call.status === "failed").length,
    costCents: Math.round(modelCost * 100),
    byCapability: [...capabilityMap.entries()]
      .map(([capability, item]) => ({ capability, ...item }))
      .sort((a, b) => b.costCents - a.costCents),
  };
  const pointsOk = run.actualPoints === runLedger.net && stepLedgers.every((item) => item.ok);
  const costOk = Math.abs(toNum(run.actualCost) - modelCost) <= COST_EPSILON;
  const anomalies = anomaliesOf({
    run,
    steps,
    calls,
    runLedger,
    stepLedgers,
    now: new Date(),
  });

  const callsFor = (stepId: number, stepKey: string) =>
    callRows
      .filter((call) => call.runStepId === stepId || (!call.runStepId && call.stepKey === stepKey))
      .map((call) => ({
        id: call.id,
        capability: call.capability,
        provider: call.provider,
        ...callChannelMeta(call),
        model: call.model,
        status: call.status,
        units: call.units,
        unitLabel: call.unitLabel,
        rawCost: call.rawCost,
        latencyMs: call.latencyMs,
        error: call.error,
        createTime: call.createTime.toISOString(),
      }));

  return {
    run: {
      id: run.id,
      userId: run.userId,
      userLabel: row.nickname || row.username || String(run.userId),
      username: row.username ?? "",
      kind: run.kind,
      recipeKey: run.recipeKey,
      scenarioId: run.scenarioId,
      scenarioSlug: row.scenarioSlug ?? "",
      scenarioTitle: row.scenarioTitle ?? "",
      status: run.status,
      estimatePoints: run.estimatePoints,
      actualPoints: run.actualPoints,
      actualCost: run.actualCost,
      error: run.error,
      errorKind: failedStep ? classifyRunError(failedStep.errorKind, run.error) : "",
      inputs: run.inputs,
      output: run.output,
      manifestSnapshot: run.manifestSnapshot,
      pricingSnapshot: run.pricingSnapshot,
      idempotencyKey: run.idempotencyKey,
      createTime: run.createTime.toISOString(),
      startedAt: iso(run.startedAt),
      finishedAt: iso(run.finishedAt),
      canceledAt: iso(run.canceledAt),
      durationSec: secondsBetween(run.startedAt, run.finishedAt),
    },
    steps: stepRows.map((step, index) => ({
      id: step.id,
      stepKey: step.stepKey,
      orderIndex: step.orderIndex,
      status: step.status,
      attempt: step.attempt,
      maxAttempts: step.maxAttempts,
      skillId: step.skillId,
      skillVersionId: step.skillVersionId,
      aiTaskId: step.aiTaskId,
      estimatedPoints: step.estimatedPoints,
      chargedPoints: step.chargedPoints,
      refundedPoints: step.refundedPoints,
      errorKind: step.errorKind,
      error: step.error,
      promptSnapshot: step.promptSnapshot,
      inputSnapshot: step.inputSnapshot,
      outputSnapshot: step.outputSnapshot,
      priceSnapshot: step.priceSnapshot,
      startedAt: iso(step.startedAt),
      finishedAt: iso(step.finishedAt),
      durationSec: secondsBetween(step.startedAt, step.finishedAt),
      ledger: stepLedgers[index],
      modelCalls: callsFor(step.id, step.stepKey),
    })),
    modelCalls: callRows.map((call) => ({
      id: call.id,
      runStepId: call.runStepId,
      stepKey: call.stepKey,
      capability: call.capability,
      provider: call.provider,
      ...callChannelMeta(call),
      model: call.model,
      status: call.status,
      units: call.units,
      unitLabel: call.unitLabel,
      rawCost: call.rawCost,
      latencyMs: call.latencyMs,
      error: call.error,
      createTime: call.createTime.toISOString(),
    })),
    costSummary,
    pointLogs: logRows.map((log) => {
      const channel = log.refType === "ai_task" ? logChannelMap.get(Number(log.refId)) : undefined;
      return {
        id: log.id,
        runStepId: log.runStepId,
        scene: log.scene,
        entryType: log.entryType,
        points: log.points,
        balance: log.balance,
        remark: log.remark,
        idempotencyKey: log.idempotencyKey,
        createTime: log.createTime.toISOString(),
        ...(channel
          ? {
              api_config_id: channel.api_config_id,
              api_config_name: channel.api_config_name,
              api_vendor: channel.api_vendor,
            }
          : {}),
      };
    }),
    reconciliation: {
      actualPoints: run.actualPoints,
      ledgerCharged: runLedger.charged,
      ledgerRefunded: runLedger.refunded,
      ledgerNet: runLedger.net,
      pointsOk,
      actualCost: run.actualCost,
      modelCost,
      costOk,
    },
    anomalies,
  };
}

export type AdminRetryInput = {
  stepKey?: string;
  confirmRecharge?: boolean;
  continueDownstream?: boolean;
};

/** 管理员重试：默认挑第一个失败步骤；继续下游需存在 stale 步骤。 */
export async function adminRetryRun(runId: number, input: AdminRetryInput = {}): Promise<AdminRunDetail> {
  const [run] = await db.select().from(runs).where(eq(runs.id, runId)).limit(1);
  if (!run) throw new PlatformError("RUN_NOT_FOUND", "运行不存在", 404);

  const steps = await db
    .select()
    .from(runSteps)
    .where(eq(runSteps.runId, runId))
    .orderBy(asc(runSteps.orderIndex), asc(runSteps.id));

  let stepKey = (input.stepKey ?? "").trim();
  if (input.continueDownstream) {
    const stale = steps.find((step) => step.status === "stale");
    if (!stale) throw new PlatformError("INVALID_INPUT", "没有待恢复的下游步骤");
    stepKey = stale.stepKey;
  }
  if (!stepKey) {
    stepKey = steps.find((step) => step.status === "failed")?.stepKey ?? "";
  }
  if (!stepKey) throw new PlatformError("INVALID_INPUT", "没有可重试的失败步骤");

  await retryRunStep(run.userId, runId, stepKey, {
    confirmRecharge: input.confirmRecharge === true,
    continueDownstream: input.continueDownstream === true,
  });
  return getAdminRunDetail(runId);
}

/** 管理员取消：沿用用户侧取消逻辑，未执行步骤退点、等待中任务取消。 */
export async function adminCancelRun(runId: number): Promise<AdminRunDetail> {
  const [run] = await db.select().from(runs).where(eq(runs.id, runId)).limit(1);
  if (!run) throw new PlatformError("RUN_NOT_FOUND", "运行不存在", 404);
  await cancelRun(run.userId, runId);
  return getAdminRunDetail(runId);
}

/** 供场景筛选下拉：只取 Run 引用过的场景，避免拉全量目录。 */
export async function listRunScenarioOptions(): Promise<
  Array<{ id: number; slug: string; title: string }>
> {
  const rows = await db
    .selectDistinct({ id: scenarios.id, slug: scenarios.slug, title: scenarios.title })
    .from(scenarios)
    .innerJoin(runs, eq(runs.scenarioId, scenarios.id))
    .orderBy(asc(scenarios.title));
  return rows;
}
