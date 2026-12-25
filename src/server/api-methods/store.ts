import { isDeepStrictEqual } from "node:util";

import { and, asc, eq, inArray, max } from "drizzle-orm";

import {
  API_METHOD_CATALOG,
  API_METHOD_SCENES,
  apiMethodBillingUnitFor,
  apiMethodCapabilityFor,
  defaultApiMethodRequestSchema,
  defaultApiMethodResponseSchema,
  getApiMethodCatalogItem,
  isApiMethodBillingMode,
  isApiMethodBillingModeAllowed,
  isApiMethodSceneCompatible,
  isApiMethodType,
  type ApiMethodBillingMode,
  type ApiMethodType,
} from "@/lib/api-method-catalog";
import { vendorLabelForProvider } from "@/lib/provider-labels";
import {
  defaultBillingDynamicRules,
  normalizeBillingDynamicRules,
  normalizeBillingPriceTiers,
  type BillingDynamicRules,
  type BillingPriceTiers,
} from "@/server/billing-dynamic";
import { db } from "@/server/db";
import { apiConfigs, apiMethodConfigs, apiMethods } from "@/server/db/schema";
import {
  normalizeMethodPriceRules,
  type MethodPriceRules,
} from "@/server/method-pricing";
import { loadBillingPoints } from "@/server/workflow-billing";

export type ApiMethodRow = typeof apiMethods.$inferSelect;
type ApiConfigRow = typeof apiConfigs.$inferSelect;
type ApiMethodConfigRow = typeof apiMethodConfigs.$inferSelect;

export function apiMethodError(message: string, status = 400): Error {
  return Object.assign(new Error(message), { status });
}

export type ApiMethodConfigSummary = {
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

export type ApiMethodAvailability = {
  ok: boolean;
  mode: "bound" | "routes" | "legacy";
  message: string;
};

export type ApiMethodItem = {
  id: number;
  key: string;
  name: string;
  category: string;
  description: string;
  type: string;
  capability: string;
  provider: string;
  apiConfigId: number | null;
  billingMode: ApiMethodBillingMode;
  point: number;
  unit: string;
  /** 分辨率档位覆盖单位扣点（按秒为每秒扣点，其余为单次/单张扣点）。 */
  priceTiers: BillingPriceTiers;
  /** Token 模式输入/输出分离单价。 */
  priceRules: MethodPriceRules;
  /** 缓存命中与峰谷倍率。 */
  dynamicRules: BillingDynamicRules;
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

export type ApiMethodRouteAdmin = {
  id: number;
  configId: number;
  priority: number;
  weight: number;
  status: number;
  enabled: boolean;
  available: boolean;
  message: string;
  config: ApiMethodConfigSummary | null;
};

export type ApiMethodAdminItem = ApiMethodItem & {
  /** 主厂商展示名（仅后台管理接口返回，开放 API 契约不暴露厂商）。 */
  vendorLabel: string;
  vendorLabels: string[];
  apiConfig: ApiMethodConfigSummary | null;
  availability: ApiMethodAvailability;
  routes: ApiMethodRouteAdmin[];
};

export type ApiConfigOption = {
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

type ConfigSnapshot = Omit<ApiConfigOption, "enabled">;

const METHOD_SCENES = new Set<string>(Object.values(API_METHOD_SCENES).flat());

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function configSnapshotOf(row: ApiConfigRow): ConfigSnapshot {
  const config = asRecord(row.config);
  return {
    id: row.id,
    name: row.name,
    provider: row.provider,
    model: row.model,
    scene: typeof config.scene === "string" ? config.scene.trim() : "",
    status: row.status,
    hasEndpoint: Boolean(row.baseUrl.trim()),
    priority: Number(config.priority ?? 0) || 0,
  };
}

function toConfigOption(snapshot: ConfigSnapshot): ApiConfigOption {
  return { ...snapshot, enabled: snapshot.status === 1 };
}

function toConfigSummary(
  snapshot: ConfigSnapshot,
  methodType: string,
): ApiMethodConfigSummary {
  return {
    id: snapshot.id,
    name: snapshot.name,
    provider: snapshot.provider,
    model: snapshot.model,
    scene: snapshot.scene,
    status: snapshot.status,
    enabled: snapshot.status === 1,
    hasEndpoint: snapshot.hasEndpoint,
    compatible: isApiMethodSceneCompatible(methodType, snapshot.scene),
  };
}

async function loadConfigSnapshots(): Promise<ConfigSnapshot[]> {
  const rows = await db.select().from(apiConfigs);
  return rows
    .map(configSnapshotOf)
    .sort((a, b) => a.priority - b.priority || a.id - b.id);
}

async function loadConfigSnapshotById(id: number): Promise<ConfigSnapshot | null> {
  const [row] = await db.select().from(apiConfigs).where(eq(apiConfigs.id, id)).limit(1);
  return row ? configSnapshotOf(row) : null;
}

export function toApiMethodItem(row: ApiMethodRow): ApiMethodItem {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    category: row.category,
    description: row.description,
    type: row.type,
    capability: row.capability,
    provider: row.provider,
    apiConfigId: row.apiConfigId ?? null,
    billingMode: isApiMethodBillingMode(row.billingMode) ? row.billingMode : "per_call",
    point: row.point,
    unit: row.unit,
    priceTiers: normalizeBillingPriceTiers(row.priceTiers),
    priceRules: normalizeMethodPriceRules(row.priceRules),
    dynamicRules: normalizeBillingDynamicRules(row.dynamicRules),
    qps: row.qps,
    status: row.status,
    enabled: row.status === 1,
    sort: row.sort,
    requestSchema: (row.requestSchema ?? {}) as Record<string, unknown>,
    responseSchema: (row.responseSchema ?? {}) as Record<string, unknown>,
    content: row.content,
    syncSource: row.syncSource,
    createTime: row.createTime.toISOString(),
    updateTime: row.updateTime.toISOString(),
  };
}

function routeAvailabilityMessage(
  methodType: string,
  snapshot: ConfigSnapshot | null,
  configId: number,
): { config: ApiMethodConfigSummary | null; available: boolean; message: string } {
  if (!snapshot) {
    return {
      config: null,
      available: false,
      message: `配置 #${configId} 不存在`,
    };
  }
  const summary = toConfigSummary(snapshot, methodType);
  if (!summary.compatible) {
    return {
      config: summary,
      available: false,
      message: `配置「${summary.name}」的场景（${summary.scene || "未设置"}）与接口类型不匹配`,
    };
  }
  if (summary.status !== 1) {
    return { config: summary, available: false, message: `配置「${summary.name}」已停用` };
  }
  if (!summary.hasEndpoint) {
    return { config: summary, available: false, message: `配置「${summary.name}」缺少接口地址` };
  }
  return {
    config: summary,
    available: true,
    message: `可用：${summary.name}（${summary.provider} / ${summary.model || "未填模型"}）`,
  };
}

function evaluateAvailability(
  item: ApiMethodItem,
  snapshot: ConfigSnapshot | null,
  snapshots: ConfigSnapshot[],
  routes: ApiMethodRouteAdmin[],
): { apiConfig: ApiMethodConfigSummary | null; availability: ApiMethodAvailability } {
  if (routes.length > 0) {
    const enabledRoutes = routes.filter((route) => route.enabled);
    const mode = routes.length > 1 ? "routes" : "bound";
    if (!enabledRoutes.length) {
      return {
        apiConfig: snapshot ? toConfigSummary(snapshot, item.type) : null,
        availability: { ok: false, mode, message: "所有路由均已停用，请至少启用一条路由" },
      };
    }
    const available = enabledRoutes.filter((route) => route.available);
    if (available.length > 0) {
      const primary = available[0];
      const suffix =
        available.length < enabledRoutes.length
          ? `；${enabledRoutes.length - available.length} 条启用路由不可用，调用时自动跳过`
          : "";
      const message =
        routes.length > 1
          ? `已配置 ${enabledRoutes.length} 条启用路由，主渠道：${primary.config?.name}（${primary.config?.provider} / ${primary.config?.model || "未填模型"}）${suffix}`
          : `已绑定：${primary.config?.name}（${primary.config?.provider} / ${primary.config?.model || "未填模型"}）`;
      return {
        apiConfig: primary.config,
        availability: { ok: true, mode, message },
      };
    }
    return {
      apiConfig: enabledRoutes[0]?.config ?? null,
      availability: {
        ok: false,
        mode,
        message: `启用路由均不可用：${enabledRoutes
          .map((route) => `#${route.configId} ${route.message}`)
          .join("；")}`,
      },
    };
  }

  if (item.apiConfigId !== null) {
    if (!snapshot) {
      return {
        apiConfig: null,
        availability: {
          ok: false,
          mode: "bound",
          message: `绑定的接口配置 #${item.apiConfigId} 不存在，请重新选择`,
        },
      };
    }
    const summary = toConfigSummary(snapshot, item.type);
    if (!summary.compatible) {
      return {
        apiConfig: summary,
        availability: {
          ok: false,
          mode: "bound",
          message: `配置「${summary.name}」的场景（${summary.scene || "未设置"}）与接口类型不匹配`,
        },
      };
    }
    if (summary.status !== 1) {
      return {
        apiConfig: summary,
        availability: { ok: false, mode: "bound", message: `配置「${summary.name}」已停用` },
      };
    }
    if (!summary.hasEndpoint) {
      return {
        apiConfig: summary,
        availability: { ok: false, mode: "bound", message: `配置「${summary.name}」缺少接口地址` },
      };
    }
    return {
      apiConfig: summary,
      availability: {
        ok: true,
        mode: "bound",
        message: `已绑定：${summary.name}（${summary.provider} / ${summary.model || "未填模型"}）`,
      },
    };
  }

  const provider = item.provider.trim();
  const candidates = snapshots.filter(
    (config) =>
      isApiMethodSceneCompatible(item.type, config.scene) &&
      config.status === 1 &&
      config.hasEndpoint,
  );
  const matched =
    provider && provider !== "local"
      ? candidates.find(
          (config) => config.provider === provider || String(config.id) === provider,
        ) ?? null
      : candidates[0] ?? null;
  if (matched) {
    return {
      apiConfig: null,
      availability: {
        ok: true,
        mode: "legacy",
        message: `未绑定接口配置，暂按旧规则自动匹配：${matched.name}（${matched.provider} / ${matched.model || "未填模型"}）`,
      },
    };
  }
  return {
    apiConfig: null,
    availability: {
      ok: false,
      mode: "legacy",
      message: provider
        ? `未绑定接口配置，且未找到可用的「${provider}」渠道，请选择接口配置`
        : "未绑定接口配置，且该类型暂无可用渠道，请选择接口配置",
    },
  };
}

function buildAdminRoutes(
  item: ApiMethodItem,
  routeRows: ApiMethodConfigRow[],
  snapshotById: Map<number, ConfigSnapshot>,
): ApiMethodRouteAdmin[] {
  return routeRows.map((route) => {
    const snapshot = snapshotById.get(route.configId) ?? null;
    const evaluated = routeAvailabilityMessage(item.type, snapshot, route.configId);
    return {
      id: route.id,
      configId: route.configId,
      priority: route.priority,
      weight: route.weight,
      status: route.status,
      enabled: route.status === 1,
      available: route.status === 1 && evaluated.available,
      message:
        route.status === 1 ? evaluated.message : `路由已停用（${evaluated.message}）`,
      config: evaluated.config,
    };
  });
}

function enrichAdminItem(
  item: ApiMethodItem,
  snapshots: ConfigSnapshot[],
  snapshotById: Map<number, ConfigSnapshot>,
  routeRows: ApiMethodConfigRow[],
): ApiMethodAdminItem {
  const snapshot = item.apiConfigId !== null ? snapshotById.get(item.apiConfigId) ?? null : null;
  const routes = buildAdminRoutes(item, routeRows, snapshotById);
  const { apiConfig, availability } = evaluateAvailability(item, snapshot, snapshots, routes);
  const vendorLabels = Array.from(
    new Set(
      [
        ...routes.map((route) => route.config?.provider ?? ""),
        apiConfig?.provider ?? "",
        snapshot?.provider ?? "",
        item.provider,
      ]
        .filter((provider) => provider.trim())
        .map((provider) => vendorLabelForProvider(provider)),
    ),
  );
  return {
    ...item,
    vendorLabel: vendorLabels[0] ?? "未绑定厂商",
    vendorLabels,
    apiConfig,
    availability,
    routes,
  };
}

export async function listApiMethods(): Promise<ApiMethodItem[]> {
  const rows = await db
    .select()
    .from(apiMethods)
    .orderBy(asc(apiMethods.sort), asc(apiMethods.id));
  return rows.map(toApiMethodItem);
}

export async function listEnabledApiMethods(): Promise<ApiMethodItem[]> {
  const rows = await db
    .select()
    .from(apiMethods)
    .where(eq(apiMethods.status, 1))
    .orderBy(asc(apiMethods.sort), asc(apiMethods.id));
  return rows.map(toApiMethodItem);
}

export async function listApiMethodsAdminWithOptions(): Promise<{
  items: ApiMethodAdminItem[];
  configOptions: ApiConfigOption[];
}> {
  const [rows, snapshots, routeRows] = await Promise.all([
    db.select().from(apiMethods).orderBy(asc(apiMethods.sort), asc(apiMethods.id)),
    loadConfigSnapshots(),
    db
      .select()
      .from(apiMethodConfigs)
      .orderBy(asc(apiMethodConfigs.priority), asc(apiMethodConfigs.id)),
  ]);
  const snapshotById = new Map(snapshots.map((snapshot) => [snapshot.id, snapshot]));
  const routesByMethod = new Map<number, ApiMethodConfigRow[]>();
  for (const route of routeRows) {
    const list = routesByMethod.get(route.methodId) ?? [];
    list.push(route);
    routesByMethod.set(route.methodId, list);
  }
  return {
    items: rows.map((row) =>
      enrichAdminItem(
        toApiMethodItem(row),
        snapshots,
        snapshotById,
        routesByMethod.get(row.id) ?? [],
      ),
    ),
    configOptions: snapshots
      .filter((snapshot) => METHOD_SCENES.has(snapshot.scene))
      .map(toConfigOption),
  };
}

export async function getApiMethodAdminById(id: number): Promise<ApiMethodAdminItem | null> {
  const row = await getApiMethodById(id);
  if (!row) return null;
  const [snapshots, routeRows] = await Promise.all([
    loadConfigSnapshots(),
    db
      .select()
      .from(apiMethodConfigs)
      .where(eq(apiMethodConfigs.methodId, id))
      .orderBy(asc(apiMethodConfigs.priority), asc(apiMethodConfigs.id)),
  ]);
  const snapshotById = new Map(snapshots.map((snapshot) => [snapshot.id, snapshot]));
  return enrichAdminItem(toApiMethodItem(row), snapshots, snapshotById, routeRows);
}

export async function getApiMethodByKey(key: string): Promise<ApiMethodRow | null> {
  const [row] = await db
    .select()
    .from(apiMethods)
    .where(eq(apiMethods.key, key.trim()))
    .limit(1);
  return row ?? null;
}

export async function getApiMethodById(id: number): Promise<ApiMethodRow | null> {
  const [row] = await db.select().from(apiMethods).where(eq(apiMethods.id, id)).limit(1);
  return row ?? null;
}

export type ApiMethodRouteInput = {
  configId: number;
  priority?: number;
  weight?: number;
  enabled?: boolean;
};

export type NormalizedRoute = {
  configId: number;
  priority: number;
  weight: number;
  enabled: boolean;
  order: number;
};

function normalizeRoutesInput(routes: ApiMethodRouteInput[]): NormalizedRoute[] {
  const seen = new Set<number>();
  return routes.map((route, index) => {
    const configId = Number(route.configId);
    if (!Number.isInteger(configId) || configId <= 0) {
      throw apiMethodError("接口配置 ID 不合法");
    }
    if (seen.has(configId)) {
      throw apiMethodError("同一接口配置不能重复添加为路由");
    }
    seen.add(configId);
    const priority =
      route.priority === undefined ? index * 10 : Math.round(Number(route.priority));
    if (!Number.isFinite(priority)) throw apiMethodError("路由优先级必须是整数");
    const weight = route.weight === undefined ? 100 : Math.round(Number(route.weight));
    if (!Number.isFinite(weight) || weight <= 0) {
      throw apiMethodError("路由权重必须是正整数");
    }
    return { configId, priority, weight, enabled: route.enabled !== false, order: index };
  });
}

function primaryRoute(routes: NormalizedRoute[]): NormalizedRoute | null {
  const enabled = routes
    .filter((route) => route.enabled)
    .sort((a, b) => a.priority - b.priority || a.order - b.order);
  return enabled[0] ?? null;
}

async function validateRoutesForMethod(
  methodType: string,
  routes: NormalizedRoute[],
  options: { explicit: boolean; requireEnabled: boolean; enabling: boolean; nextStatus: number },
): Promise<Map<number, ConfigSnapshot>> {
  const enabledRoutes = routes.filter((route) => route.enabled);
  if (options.nextStatus === 1 && options.requireEnabled && !enabledRoutes.length) {
    throw apiMethodError("请先为接口方法绑定至少一条启用的接口配置后再启用");
  }
  const snapshots = new Map<number, ConfigSnapshot>();
  for (const route of routes) {
    const snapshot = await loadConfigSnapshotById(route.configId);
    if (!snapshot) {
      throw apiMethodError(
        options.explicit
          ? "所选接口配置不存在"
          : `路由引用的接口配置 #${route.configId} 不存在，请重新选择`,
      );
    }
    snapshots.set(route.configId, snapshot);
    if (!isApiMethodSceneCompatible(methodType, snapshot.scene)) {
      throw apiMethodError(
        options.explicit
          ? "所选接口配置的场景与接口方法类型不匹配"
          : `接口配置「${snapshot.name}」的场景与接口方法类型不匹配`,
      );
    }
    if (options.nextStatus === 1 && route.enabled) {
      if (snapshot.status !== 1) {
        throw apiMethodError(
          options.enabling
            ? `所选接口配置「${snapshot.name}」已停用，无法启用接口方法`
            : `所选接口配置「${snapshot.name}」已停用，请先启用该配置或停用当前接口方法`,
        );
      }
      if (!snapshot.hasEndpoint) {
        throw apiMethodError(
          options.enabling
            ? `所选接口配置「${snapshot.name}」缺少接口地址，无法启用接口方法`
            : `所选接口配置「${snapshot.name}」缺少接口地址`,
        );
      }
    }
  }
  return snapshots;
}

export type ApiMethodPatch = {
  name?: string;
  category?: string;
  description?: string;
  content?: string;
  requestSchema?: Record<string, unknown>;
  responseSchema?: Record<string, unknown>;
  sort?: number;
  status?: number;
  point?: number;
  billingMode?: ApiMethodBillingMode;
  unit?: string;
  priceTiers?: BillingPriceTiers;
  priceRules?: MethodPriceRules;
  dynamicRules?: BillingDynamicRules;
  qps?: number;
  provider?: string;
  apiConfigId?: number | null;
  routes?: ApiMethodRouteInput[] | null;
};

export type ApiMethodUpdatePlan = {
  id: number;
  next: Partial<typeof apiMethods.$inferInsert>;
  routesTouched: boolean;
  nextRoutes: NormalizedRoute[] | null;
};

type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function prepareApiMethodUpdate(
  id: number,
  patch: ApiMethodPatch,
): Promise<ApiMethodUpdatePlan> {
  const current = await getApiMethodById(id);
  if (!current) throw apiMethodError("接口方法不存在", 404);
  if (
    (patch.name !== undefined ||
      patch.category !== undefined ||
      patch.description !== undefined ||
      patch.content !== undefined ||
      patch.requestSchema !== undefined ||
      patch.responseSchema !== undefined ||
      patch.sort !== undefined) &&
    current.syncSource !== "custom"
  ) {
    throw apiMethodError("内置目录方法的名称、说明等元数据由代码目录同步维护，仅支持修改计费、路由与启停");
  }
  if (patch.routes !== undefined && patch.apiConfigId !== undefined) {
    throw apiMethodError("apiConfigId 与 routes 不能同时提交");
  }
  const currentConfigId = current.apiConfigId ?? null;
  const bindingChanged =
    patch.apiConfigId !== undefined && (patch.apiConfigId ?? null) !== currentConfigId;
  const nextConfigId =
    patch.apiConfigId !== undefined ? patch.apiConfigId ?? null : currentConfigId;
  const nextStatus = patch.status ?? current.status;
  const enabling = nextStatus === 1 && current.status !== 1;
  const currentRoutes = await db
    .select()
    .from(apiMethodConfigs)
    .where(eq(apiMethodConfigs.methodId, id))
    .orderBy(asc(apiMethodConfigs.priority), asc(apiMethodConfigs.id));

  let nextRoutes: NormalizedRoute[] | null = null;
  let routesTouched = false;
  let snapshots = new Map<number, ConfigSnapshot>();

  if (patch.routes !== undefined) {
    routesTouched = true;
    nextRoutes = normalizeRoutesInput(patch.routes ?? []);
    snapshots = await validateRoutesForMethod(current.type, nextRoutes, {
      explicit: true,
      requireEnabled: true,
      enabling,
      nextStatus,
    });
  } else if (bindingChanged) {
    routesTouched = true;
    if (nextConfigId !== null) {
      if (nextStatus === 1) {
        snapshots = await validateRoutesForMethod(
          current.type,
          [{ configId: nextConfigId, priority: 0, weight: 100, enabled: true, order: 0 }],
          { explicit: true, requireEnabled: true, enabling, nextStatus },
        );
      } else {
        snapshots = await validateRoutesForMethod(
          current.type,
          [{ configId: nextConfigId, priority: 0, weight: 100, enabled: true, order: 0 }],
          { explicit: true, requireEnabled: false, enabling, nextStatus },
        );
      }
      nextRoutes = [{ configId: nextConfigId, priority: 0, weight: 100, enabled: true, order: 0 }];
    } else {
      if (nextStatus === 1 && (bindingChanged || enabling)) {
        throw apiMethodError("请先为接口方法绑定可用的接口配置后再启用");
      }
      nextRoutes = [];
    }
  } else if (nextStatus === 1 && (enabling || currentRoutes.length > 0)) {
    if (currentRoutes.length > 0) {
      const existing: NormalizedRoute[] = currentRoutes.map((route, index) => ({
        configId: route.configId,
        priority: route.priority,
        weight: route.weight,
        enabled: route.status === 1,
        order: index,
      }));
      snapshots = await validateRoutesForMethod(current.type, existing, {
        explicit: false,
        requireEnabled: true,
        enabling,
        nextStatus,
      });
      if (enabling) nextRoutes = existing;
    } else if (nextConfigId === null && enabling) {
      throw apiMethodError("请先为接口方法绑定可用的接口配置后再启用");
    } else if (nextConfigId !== null && enabling) {
      snapshots = await validateRoutesForMethod(
        current.type,
        [{ configId: nextConfigId, priority: 0, weight: 100, enabled: true, order: 0 }],
        { explicit: true, requireEnabled: true, enabling, nextStatus },
      );
    }
  }

  // 兼容旧逻辑：显式绑定切换时，即使未启用也会校验配置存在与场景匹配
  if (bindingChanged && nextConfigId !== null && !snapshots.has(nextConfigId)) {
    const snapshot = await loadConfigSnapshotById(nextConfigId);
    if (!snapshot) throw apiMethodError("所选接口配置不存在");
    if (!isApiMethodSceneCompatible(current.type, snapshot.scene)) {
      throw apiMethodError("所选接口配置的场景与接口方法类型不匹配");
    }
    snapshots.set(nextConfigId, snapshot);
  }

  const nextBillingMode = patch.billingMode ?? (isApiMethodBillingMode(current.billingMode) ? current.billingMode : "per_call");
  if (!isApiMethodBillingMode(nextBillingMode) || !isApiMethodBillingModeAllowed(nextBillingMode, current.type)) {
    throw apiMethodError("同步方法不支持按秒计费，请选择其他计费方式");
  }
  if (patch.unit !== undefined) {
    const unit = patch.unit.trim();
    if (!unit || unit.length > 16) throw apiMethodError("计费单位不能为空且不超过 16 个字符");
  }

  const next: Partial<typeof apiMethods.$inferInsert> = { updateTime: new Date() };
  if (patch.name !== undefined) next.name = patch.name;
  if (patch.category !== undefined) next.category = patch.category;
  if (patch.description !== undefined) next.description = patch.description;
  if (patch.content !== undefined) next.content = patch.content;
  if (patch.requestSchema !== undefined) next.requestSchema = patch.requestSchema;
  if (patch.responseSchema !== undefined) next.responseSchema = patch.responseSchema;
  if (patch.sort !== undefined) next.sort = patch.sort;
  if (patch.status !== undefined) next.status = patch.status;
  if (patch.point !== undefined) next.point = patch.point;
  if (patch.billingMode !== undefined) {
    next.billingMode = patch.billingMode;
    if (patch.unit === undefined) next.unit = apiMethodBillingUnitFor(nextBillingMode);
  }
  if (patch.unit !== undefined) next.unit = patch.unit.trim();
  if (patch.priceTiers !== undefined) next.priceTiers = normalizeBillingPriceTiers(patch.priceTiers);
  if (patch.priceRules !== undefined) next.priceRules = normalizeMethodPriceRules(patch.priceRules);
  if (patch.dynamicRules !== undefined) next.dynamicRules = normalizeBillingDynamicRules(patch.dynamicRules);
  if (patch.qps !== undefined) next.qps = patch.qps;
  if (patch.provider !== undefined) next.provider = patch.provider;

  if (routesTouched) {
    const primary = nextRoutes ? primaryRoute(nextRoutes) : null;
    const primaryConfigId = primary?.configId ?? null;
    next.apiConfigId = primaryConfigId;
    if (primaryConfigId !== null) {
      const snapshot =
        snapshots.get(primaryConfigId) ?? (await loadConfigSnapshotById(primaryConfigId));
      if (snapshot) next.provider = snapshot.provider;
    }
  } else if (patch.apiConfigId !== undefined) {
    next.apiConfigId = nextConfigId;
  }

  return { id, next, routesTouched, nextRoutes };
}

export async function applyApiMethodUpdate(
  tx: DbTransaction,
  plan: ApiMethodUpdatePlan,
): Promise<ApiMethodItem> {
  const { id, next, routesTouched, nextRoutes } = plan;
  const [row] = await tx
    .update(apiMethods)
    .set(next)
    .where(eq(apiMethods.id, id))
    .returning();
  if (!row) throw new Error("更新接口方法失败");
  if (routesTouched) {
    await tx.delete(apiMethodConfigs).where(eq(apiMethodConfigs.methodId, id));
    if (nextRoutes && nextRoutes.length > 0) {
      await tx.insert(apiMethodConfigs).values(
        nextRoutes.map((route) => ({
          methodId: id,
          configId: route.configId,
          priority: route.priority,
          weight: route.weight,
          status: route.enabled ? 1 : 0,
          updateTime: new Date(),
        })),
      );
    }
  }
  return toApiMethodItem(row);
}

export async function updateApiMethod(id: number, patch: ApiMethodPatch): Promise<ApiMethodItem> {
  const plan = await prepareApiMethodUpdate(id, patch);
  return db.transaction((tx) => applyApiMethodUpdate(tx, plan));
}

export type CreateApiMethodInput = {
  key: string;
  name: string;
  category?: string;
  description?: string;
  type: ApiMethodType;
  capability?: string;
  billingMode?: ApiMethodBillingMode;
  point?: number;
  unit?: string;
  priceTiers?: BillingPriceTiers;
  priceRules?: MethodPriceRules;
  dynamicRules?: BillingDynamicRules;
  qps?: number;
  enabled?: boolean;
  sort?: number;
  requestSchema?: Record<string, unknown>;
  responseSchema?: Record<string, unknown>;
  content?: string;
  routes?: ApiMethodRouteInput[];
};

const METHOD_KEY_PATTERN = /^[a-z][a-z0-9_]{2,63}$/;

export async function createApiMethod(input: CreateApiMethodInput): Promise<ApiMethodItem> {
  const key = input.key.trim().toLowerCase();
  if (!METHOD_KEY_PATTERN.test(key)) {
    throw apiMethodError("方法标识需以小写字母开头，由小写字母、数字、下划线组成，长度 3-64");
  }
  if (getApiMethodCatalogItem(key)) {
    throw apiMethodError("该标识与内置目录方法冲突，请更换方法标识", 409);
  }
  const existing = await getApiMethodByKey(key);
  if (existing) throw apiMethodError("接口方法标识已存在", 409);
  const name = input.name.trim();
  if (!name) throw apiMethodError("接口方法名称不能为空");
  if (name.length > 128) throw apiMethodError("接口方法名称不能超过 128 个字符");
  if (!isApiMethodType(input.type)) throw apiMethodError("接口方法类型不合法");

  const billingMode = input.billingMode ?? "per_call";
  if (!isApiMethodBillingMode(billingMode)) throw apiMethodError("计费方式不合法");
  if (!isApiMethodBillingModeAllowed(billingMode, input.type)) {
    throw apiMethodError("同步方法不支持按秒计费，请选择其他计费方式");
  }
  const billingPoints = await loadBillingPoints();
  const catalogItem = getApiMethodCatalogItem(key);
  const fallbackPoints = catalogItem?.defaultPoints ?? 0;
  const point = Math.max(0, Math.round(input.point ?? billingPoints.get(key) ?? fallbackPoints));
  const qps = Math.max(0, Math.round(input.qps ?? 0));
  const unit = (input.unit ?? apiMethodBillingUnitFor(billingMode)).trim() || apiMethodBillingUnitFor(billingMode);
  if (unit.length > 16) throw apiMethodError("计费单位不能超过 16 个字符");
  const capability = (input.capability?.trim() || apiMethodCapabilityFor(input.type)).slice(0, 32);
  const status = input.enabled === true ? 1 : 0;
  const routes = normalizeRoutesInput(input.routes ?? []);
  const snapshots = await validateRoutesForMethod(input.type, routes, {
    explicit: true,
    requireEnabled: status === 1,
    enabling: status === 1,
    nextStatus: status,
  });
  const primary = primaryRoute(routes);
  const primarySnapshot = primary ? snapshots.get(primary.configId) ?? null : null;

  const maxRows = await db
    .select({ value: max(apiMethods.sort) })
    .from(apiMethods);
  const nextSort = input.sort ?? Number(maxRows[0]?.value ?? 0) + 10;
  const content =
    input.content?.trim() ||
    (input.type === "image" || input.type === "video"
      ? `POST /api/open/ai/tasks，body 传入 req_key=${key} 与 data.prompt 即可创建任务，返回 task_id；随后 GET /api/open/ai/tasks/{task_id} 轮询结果。`
      : `POST /api/open/ai/tasks，body 传入 req_key=${key}，同步返回 result.json`);

  const row = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(apiMethods)
      .values({
        key,
        name,
        category: input.category?.trim() || input.type,
        description: input.description?.trim() || "",
        type: input.type,
        capability,
        provider: primarySnapshot?.provider ?? "",
        apiConfigId: primary?.configId ?? null,
        billingMode,
        point,
        unit,
        priceTiers: normalizeBillingPriceTiers(input.priceTiers ?? {}),
        priceRules: normalizeMethodPriceRules(input.priceRules ?? {}),
        dynamicRules: normalizeBillingDynamicRules(input.dynamicRules ?? defaultBillingDynamicRules()),
        qps,
        status,
        sort: nextSort,
        requestSchema: input.requestSchema ?? defaultApiMethodRequestSchema(input.type),
        responseSchema: input.responseSchema ?? defaultApiMethodResponseSchema(input.type),
        content,
        syncSource: "custom",
        updateTime: new Date(),
      })
      .returning();
    if (!created) throw new Error("创建接口方法失败");
    if (routes.length > 0) {
      await tx.insert(apiMethodConfigs).values(
        routes.map((route) => ({
          methodId: created.id,
          configId: route.configId,
          priority: route.priority,
          weight: route.weight,
          status: route.enabled ? 1 : 0,
          updateTime: new Date(),
        })),
      );
    }
    return created;
  });
  return toApiMethodItem(row);
}

export async function deleteApiMethod(id: number): Promise<{ id: number }> {
  const current = await getApiMethodById(id);
  if (!current) throw apiMethodError("接口方法不存在", 404);
  if (current.syncSource !== "custom") {
    throw apiMethodError("内置目录方法不能删除，只能停用");
  }
  await db.delete(apiMethods).where(eq(apiMethods.id, id));
  return { id };
}

export type ApiMethodSyncResult = { created: number; updated: number; total: number };

/**
 * 以代码目录为事实源补齐方法：
 * - 目录新增项插入，默认点数优先取计费矩阵同名规则，其次取目录默认值
 * - 已有项只刷新名称/说明/入参出参等元数据，保留后台改过的点数、计费方式、单位、QPS、接口配置绑定与启停状态
 * - 目录移除项不自动删除历史行；自定义方法不受同步影响
 */
export async function syncApiMethodCatalog(): Promise<ApiMethodSyncResult> {
  const [existingRows, billingPoints] = await Promise.all([
    db.select().from(apiMethods),
    loadBillingPoints(),
  ]);
  const existing = new Map(existingRows.map((row) => [row.key, row]));
  let created = 0;
  let updated = 0;

  for (const item of API_METHOD_CATALOG) {
    const current = existing.get(item.key);
    if (!current) {
      const configured = billingPoints.get(item.key);
      const point = Math.max(0, Math.round(configured ?? item.defaultPoints));
      await db
        .insert(apiMethods)
        .values({
          key: item.key,
          name: item.name,
          category: item.category,
          description: item.description,
          type: item.type,
          capability: item.capability,
          point,
          unit: item.unit,
          sort: item.sort,
          requestSchema: item.requestSchema,
          responseSchema: item.responseSchema,
          content: item.content,
          syncSource: "catalog",
          updateTime: new Date(),
        })
        .onConflictDoNothing();
      created += 1;
      continue;
    }

    const metadataChanged =
      current.name !== item.name ||
      current.category !== item.category ||
      current.description !== item.description ||
      current.type !== item.type ||
      current.capability !== item.capability ||
      current.sort !== item.sort ||
      current.content !== item.content ||
      !isDeepStrictEqual(current.requestSchema, item.requestSchema) ||
      !isDeepStrictEqual(current.responseSchema, item.responseSchema);
    if (!metadataChanged) continue;

    await db
      .update(apiMethods)
      .set({
        name: item.name,
        category: item.category,
        description: item.description,
        type: item.type,
        capability: item.capability,
        sort: item.sort,
        requestSchema: item.requestSchema,
        responseSchema: item.responseSchema,
        content: item.content,
        updateTime: new Date(),
      })
      .where(eq(apiMethods.id, current.id));
    updated += 1;
  }

  return { created, updated, total: API_METHOD_CATALOG.length };
}

export async function methodsUsingConfigIds(methodIds: number[]): Promise<number[]> {
  if (!methodIds.length) return [];
  const rows = await db
    .select({ id: apiMethods.id })
    .from(apiMethods)
    .where(inArray(apiMethods.id, methodIds));
  return rows.map((row) => row.id);
}

export async function routeConfigIdsOfMethod(methodId: number): Promise<number[]> {
  const rows = await db
    .select({ configId: apiMethodConfigs.configId })
    .from(apiMethodConfigs)
    .where(and(eq(apiMethodConfigs.methodId, methodId)));
  return rows.map((row) => row.configId);
}
