import { localRequest } from "./client";

export type ScenarioFieldKind = "text" | "image" | "video" | "audio";

export type ScenarioCatalogField = {
  name: string;
  label: string;
  kind: ScenarioFieldKind;
  required: boolean;
  defaultValue: unknown;
};

export type ScenarioCatalogStep = {
  stepKey: string;
  skillSlug: string;
  label: string;
};

export type ScenarioCatalogItem = {
  slug: string;
  title: string;
  subtitle: string;
  category: string;
  coverUrl: string;
  navGroup: string;
  memberLevelMin: number;
  maxPoints: number;
  inputFields: ScenarioCatalogField[];
  steps: ScenarioCatalogStep[];
};

export type RunLedgerItem = {
  id: number;
  entryType: string;
  points: number;
  balance: number;
  scene: string;
  runStepId: number | null;
  remark: string;
  createTime: string;
};

export type RunStepItem = {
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
  steps: RunStepItem[];
  ledger: RunLedgerItem[];
};

export type ScenarioRunInputs = Record<string, unknown>;

export type UploadedImage = {
  url: string;
  fileName: string;
  size: number;
  mime: string;
};

export function fetchScenarioCatalog() {
  return localRequest<{ items: ScenarioCatalogItem[] }>("/api/front/catalog");
}

export function fetchScenarioCatalogItem(slug: string) {
  return localRequest<ScenarioCatalogItem>(
    `/api/front/catalog?slug=${encodeURIComponent(slug)}`,
  );
}

export function createScenarioRun(input: {
  scenarioSlug: string;
  inputs: ScenarioRunInputs;
  idempotencyKey: string;
}) {
  return localRequest<RunSummary>("/api/front/runs", {
    method: "POST",
    body: input,
  });
}

export function fetchRunSummary(runId: number) {
  return localRequest<RunSummary>(`/api/front/runs/${runId}`);
}

export function retryRunStep(
  runId: number,
  stepKey: string,
  options: { confirmRecharge?: boolean; continueDownstream?: boolean } = {},
) {
  return localRequest<RunSummary>(
    `/api/front/runs/${runId}/steps/${encodeURIComponent(stepKey)}/retry`,
    { method: "POST", body: options },
  );
}

export function cancelRun(runId: number) {
  return localRequest<RunSummary>(`/api/front/runs/${runId}/cancel`, {
    method: "POST",
  });
}

export function toCanvasFromRun(runId: number, title?: string) {
  return localRequest<{ projectId: number; nodeCount: number; edgeCount: number }>(
    `/api/front/runs/${runId}/to-canvas`,
    { method: "POST", body: { title: title ?? "" } },
  );
}

export function uploadScenarioMedia(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  return localRequest<UploadedImage>("/api/front/uploads", {
    method: "POST",
    formData,
  });
}

export function isRunActive(status: string): boolean {
  return status === "pending" || status === "running" || status === "waiting_async";
}

export function runStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    pending: "排队中",
    running: "运行中",
    waiting_async: "等待外部服务",
    succeeded: "已完成",
    failed: "失败",
    cancelled: "已取消",
  };
  return labels[status] ?? status;
}
