import type { ApiMethodBillingMode } from "@/lib/api-method-catalog";

import { localAdminRequest, type AdminChannelCostInput } from "./admin";

export type AdminApiMethodConfigSummary = {
  id: number;
  name: string;
  provider: string;
  model: string;
  scene: string;
  status: number;
  enabled: boolean;
  hasEndpoint: boolean;
  compatible: boolean;
};

export type AdminApiMethodAvailability = {
  ok: boolean;
  mode: "bound" | "routes" | "legacy";
  message: string;
};

export type AdminApiMethodRoute = {
  id: number;
  configId: number;
  priority: number;
  weight: number;
  status: number;
  enabled: boolean;
  available: boolean;
  message: string;
  config: AdminApiMethodConfigSummary | null;
};

export type AdminObservabilityStat = {
  requests: number;
  succeeded: number;
  failed: number;
  successRate: number | null;
  avgLatencyMs: number | null;
  lastCallAt: string | null;
  taskCount: number;
  pointsConsumed: number;
  upstreamCost: number;
};

export type AdminApiMethodRouteInput = {
  configId: number;
  priority?: number;
  weight?: number;
  enabled?: boolean;
};

export type AdminApiMethodConfigOption = {
  id: number;
  name: string;
  provider: string;
  model: string;
  scene: string;
  status: number;
  enabled: boolean;
  hasEndpoint: boolean;
  priority: number;
};

export type AdminApiMethodPriceRules = {
  inputPoint: number;
  outputPoint: number;
};

export type AdminApiMethodDynamicRules = {
  cacheHitMultiplier: number;
  peakMultiplier: number;
  peakRules: {
    timezone: string;
    weekdays: number[];
    windows: { start: string; end: string }[];
    holidays: string[];
  };
};

export type AdminApiMethodDynamicRulesInput = {
  cacheHitMultiplier: number;
  peakMultiplier: number;
  peakRules: {
    timezone: string;
    weekdays: number[];
    windows: string[] | { start: string; end: string }[];
    holidays: string[];
  };
};

export type AdminApiMethod = {
  id: number;
  key: string;
  name: string;
  category: string;
  description: string;
  type: string;
  capability: string;
  provider: string;
  vendorLabel: string;
  vendorLabels: string[];
  apiConfigId: number | null;
  apiConfig: AdminApiMethodConfigSummary | null;
  availability: AdminApiMethodAvailability;
  routes: AdminApiMethodRoute[];
  stats?: AdminObservabilityStat;
  billingMode: ApiMethodBillingMode;
  point: number;
  unit: string;
  priceTiers: Record<string, number>;
  priceRules: AdminApiMethodPriceRules;
  dynamicRules: AdminApiMethodDynamicRules;
  qps: number;
  status: number;
  enabled: boolean;
  sort: number;
  requestSchema: Record<string, unknown>;
  responseSchema: Record<string, unknown>;
  content: string;
  syncSource: string;
  createTime: string;
  updateTime: string;
};

export type AdminApiMethodsPayload = {
  items: AdminApiMethod[];
  configOptions: AdminApiMethodConfigOption[];
  statsDays?: number;
};

export type ApiMethodSyncResult = {
  created: number;
  updated: number;
  total: number;
};

export async function fetchAdminApiMethods(): Promise<AdminApiMethodsPayload> {
  return localAdminRequest<AdminApiMethodsPayload>("/api/admin/api-methods");
}

export async function updateAdminApiMethod(
  id: number,
  patch: {
    enabled?: boolean;
    point?: number;
    billingMode?: ApiMethodBillingMode;
    unit?: string;
    priceTiers?: Record<string, number>;
    priceRules?: AdminApiMethodPriceRules;
    dynamicRules?: AdminApiMethodDynamicRulesInput;
    qps?: number;
    provider?: string;
    apiConfigId?: number | null;
    routes?: AdminApiMethodRouteInput[];
    name?: string;
    category?: string;
    description?: string;
    content?: string;
    requestSchema?: Record<string, unknown>;
    responseSchema?: Record<string, unknown>;
    sort?: number;
    channelCosts?: AdminChannelCostInput[];
  },
): Promise<AdminApiMethod> {
  const result = await localAdminRequest<{
    method: AdminApiMethod | null;
    channels: Array<{ id: number; pricing: Record<string, unknown>; summary: string }>;
  }>("/api/admin/api-methods/save", {
    method: "PUT",
    body: { id, ...patch },
  });
  if (!result.method) throw new Error("接口方法保存结果缺少方法数据");
  return result.method;
}

export async function createAdminApiMethod(payload: {
  key: string;
  name: string;
  category?: string;
  description?: string;
  type: string;
  capability?: string;
  billingMode?: ApiMethodBillingMode;
  point?: number;
  unit?: string;
  priceTiers?: Record<string, number>;
  priceRules?: AdminApiMethodPriceRules;
  dynamicRules?: AdminApiMethodDynamicRulesInput;
  qps?: number;
  enabled?: boolean;
  sort?: number;
  requestSchema?: Record<string, unknown>;
  responseSchema?: Record<string, unknown>;
  content?: string;
  routes?: AdminApiMethodRouteInput[];
}): Promise<AdminApiMethod> {
  return localAdminRequest<AdminApiMethod>("/api/admin/api-methods", {
    method: "POST",
    body: payload,
  });
}

export async function deleteAdminApiMethod(id: number): Promise<{ id: number }> {
  return localAdminRequest<{ id: number }>("/api/admin/api-methods", {
    method: "DELETE",
    body: { id },
  });
}

export async function syncAdminApiMethods(): Promise<ApiMethodSyncResult> {
  return localAdminRequest<ApiMethodSyncResult>("/api/admin/api-methods/sync", {
    method: "POST",
    body: {},
  });
}
