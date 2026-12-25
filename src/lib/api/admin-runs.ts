import { localAdminRequest } from "./admin";

export type RunAnomaly =
  | "failed"
  | "stuck"
  | "async_timeout"
  | "points_mismatch"
  | "cost_mismatch"
  | "billing_unconfigured"
  | "refund_missing";

export const RUN_ANOMALY_LABELS: Record<RunAnomaly, string> = {
  failed: "运行失败",
  stuck: "疑似卡住",
  async_timeout: "异步超时",
  points_mismatch: "点数不平",
  cost_mismatch: "成本不平",
  billing_unconfigured: "计费未配置",
  refund_missing: "失败未退款",
};

export type AdminRunFilters = {
  status?: string;
  userId?: number;
  scenarioId?: number;
  from?: string;
  to?: string;
  anomalyOnly?: boolean;
  page?: number;
  pageSize?: number;
};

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
  anomalies: RunAnomaly[];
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
      api_config_id?: number | null;
      api_config_name?: string;
      api_vendor?: string;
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
    api_config_id?: number | null;
    api_config_name?: string;
    api_vendor?: string;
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
  anomalies: RunAnomaly[];
};

function qs(params: AdminRunFilters): string {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === "") return;
    search.set(key, key === "anomalyOnly" ? (value ? "1" : "0") : String(value));
  });
  const text = search.toString();
  return text ? `?${text}` : "";
}

export function fetchAdminRuns(params: AdminRunFilters = {}) {
  return localAdminRequest<AdminRunListResult>(`/api/admin/runs${qs(params)}`);
}

export function fetchAdminRunDetail(id: number) {
  return localAdminRequest<AdminRunDetail>(`/api/admin/runs/${id}`);
}

export function fetchAdminRunScenarioOptions() {
  return localAdminRequest<{ items: Array<{ id: number; slug: string; title: string }> }>(
    "/api/admin/runs/options",
  );
}

export function retryAdminRun(
  id: number,
  input: { stepKey?: string; confirmRecharge?: boolean; continueDownstream?: boolean } = {},
) {
  return localAdminRequest<AdminRunDetail>(`/api/admin/runs/${id}/retry`, {
    method: "POST",
    body: input,
  });
}

export function cancelAdminRun(id: number) {
  return localAdminRequest<AdminRunDetail>(`/api/admin/runs/${id}/cancel`, {
    method: "POST",
    body: {},
  });
}
