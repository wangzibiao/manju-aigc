import { asc, eq } from "drizzle-orm";

import {
  API_METHOD_BILLING_MODE_LABELS,
  API_METHOD_TYPE_LABELS,
  isApiMethodBillingMode,
  isApiMethodType,
} from "@/lib/api-method-catalog";
import { vendorLabelForProvider, apiSceneLabel } from "@/lib/provider-labels";
import { recordAudit } from "@/server/audit";
import {
  COST_RESOLUTION_OPTIONS,
  COST_UNIT_OPTIONS,
  costPricingInputOf,
  evaluateCost,
  mergeCostPricingParams,
  parseCostPricingInput,
  readCostPricing,
  summarizeCostPricing,
  type CostPeakRules,
  type CostPricing,
  type CostUsage,
} from "@/server/cost-pricing";
import {
  billingDynamicRulesActive,
  summarizeBillingDynamicRules,
  summarizeBillingPriceTiers,
  type BillingDynamicRules,
  type BillingPriceTiers,
} from "@/server/billing-dynamic";
import {
  FRONT_TOOL_CATALOG,
  frontScenesForBilling,
  frontToolMeta,
  generationSceneBillingKey,
  listFrontToolMappingOptions,
  loadFrontToolMethodAliases,
  resolveFrontToolMethodKey,
  type FrontToolMappingOption,
} from "@/server/billing-points";
import { apiConfigs, apiMethodConfigs, apiMethods, db } from "@/server/db";
import {
  methodBasePoints,
  methodPricingFromRow,
  summarizeMethodPricing,
  type MethodPriceRules,
  type MethodPricing,
} from "@/server/method-pricing";
import { adminPackageList } from "@/server/packages";

export type BillingOption = {
  value: string;
  label: string;
  hint?: string;
};

export type BillingToolOption = {
  value: string;
  label: string;
  group: string;
  models: string[];
  scenes: string[];
  vendorLabel?: string;
  typeLabel?: string;
  isLegacy?: boolean;
};

export type ChannelCostItem = {
  id: number;
  name: string;
  provider: string;
  vendorLabel: string;
  scene: string;
  sceneLabel: string;
  model: string;
  protocol: string;
  endpoint: string;
  status: number;
  toolKey: string;
  toolName: string;
  costUnit: string;
  costUnitLabel: string;
  priceCents: number;
  resolutionPrices: Record<string, number>;
  inputPriceCents: number;
  outputPriceCents: number;
  cacheHitInputPriceCents: number;
  peakMultiplier: number;
  peakRules: CostPeakRules;
  configured: boolean;
  summary: string;
  /** 后台估算利润用的参考单次成本（分）。 */
  referenceCostCents: number;
  referenceLabel: string;
  updateTime: number;
  /** 绑定到该渠道的开放 API 计费项（主备路由或旧版单绑定）。 */
  openApiMethods: Array<{ key: string; name: string }>;
  /** 前台生成服务商类型：图片/视频；非前台生成场景为空。 */
  frontProvider: "image" | "video" | "";
  /** 场景是否被前台工具目录使用（含前台生成服务商场景）。 */
  frontScene: boolean;
};

export type BillingMethodScenario = {
  key: string;
  label: string;
  resolution?: string;
  points: number;
  revenueCents: number;
  costConfigured: boolean;
  costCents: number;
  profitCents: number;
  marginBp: number | null;
};

export type BillingMethodChannel = {
  configId: number;
  name: string;
  provider: string;
  vendorLabel: string;
  model: string;
  scene: string;
  priority: number;
  status: number;
  enabled: boolean;
  costConfigured: boolean;
  costUnit: string;
  costUnitLabel: string;
  costSummary: string;
  referenceCostCents: number;
  referenceLabel: string;
};

/** 以接口方法为中心的成本—扣点（售价）—利润汇总；售价唯一来源为 api_methods。 */
export type BillingMethodEconomics = {
  id: number;
  key: string;
  name: string;
  type: string;
  typeLabel: string;
  status: number;
  enabled: boolean;
  provider: string;
  vendorLabel: string;
  vendorLabels: string[];
  points: number;
  pointsSource: "method";
  matrixId: null;
  memberLevel: string;
  billingMode: MethodPricing["mode"];
  billingModeLabel: string;
  unit: string;
  priceRules: MethodPriceRules;
  priceTiers: BillingPriceTiers;
  dynamicRules: BillingDynamicRules;
  priceTierSummary: string;
  dynamicSummary: string;
  pricingSummary: string;
  revenueCents: number;
  costConfigured: boolean;
  costCents: number;
  profitCents: number;
  marginBp: number | null;
  costSummary: string;
  referenceLabel: string;
  channels: BillingMethodChannel[];
  scenarios: BillingMethodScenario[];
  /** 复用该计费项的前台工具（直接同名或后台映射）。 */
  frontTools: Array<{ key: string; label: string; group: string }>;
};

export type BillingOverviewOptions = {
  tools: BillingToolOption[];
  memberLevels: BillingOption[];
  costUnits: Array<{
    value: string;
    label: string;
    hint: string;
    priceLabel: string;
    supportsResolutionTiers: boolean;
    usesTokenPrices: boolean;
    supportsCachePricing: boolean;
    supportsPeakPricing: boolean;
  }>;
  resolutions: string[];
};

export type BillingMatrixOverview = {
  pointValueCents: number;
  packageCount: number;
  warning: string;
  channels: ChannelCostItem[];
  methods: BillingMethodEconomics[];
  options: BillingOverviewOptions;
  toolMappings: FrontToolMappingOption[];
};

function toSeconds(date: Date): number {
  return Math.round(date.getTime() / 1000);
}

function toRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * 点值由本地会员套餐推导：总售价（分）÷ 总点数，按在售套餐加权。
 * 无在售套餐时返回 0，此时毛利不可算。
 */
export async function resolvePointValueCents(): Promise<{ pointValueCents: number; packageCount: number }> {
  try {
    const packages = await adminPackageList();
    const usable = packages.filter(
      (item) =>
        Number(item.status ?? 1) !== 0 &&
        Number(item.points ?? 0) > 0 &&
        Number(item.price ?? 0) > 0,
    );
    const totalPoints = usable.reduce((sum, item) => sum + Number(item.points ?? 0), 0);
    const totalPrice = usable.reduce((sum, item) => sum + Number(item.price ?? 0), 0);
    return {
      pointValueCents: totalPoints > 0 ? Math.round(totalPrice / totalPoints) : 0,
      packageCount: usable.length,
    };
  } catch {
    return { pointValueCents: 0, packageCount: 0 };
  }
}

function sceneToTool(scene: string): string {
  const key = scene.trim().toLowerCase();
  if (!key) return "default";
  return generationSceneBillingKey(key) ?? key;
}

const TYPE_ORDER = ["text", "image", "video", "vision", "asr", "tts", "link_parse"];

function buildOverviewOptions(
  configRows: (typeof apiConfigs.$inferSelect)[],
  methodRows: MethodRowLite[],
  routeRows: { methodId: number; configId: number; status: number; priority: number }[],
  aliases: Record<string, string>,
): BillingOverviewOptions {
  const configById = new Map(configRows.map((row) => [row.id, row]));
  const methodById = new Map(methodRows.map((row) => [row.id, row]));
  const sceneModels = new Map<string, Set<string>>();
  for (const row of configRows) {
    const scene = str(toRecord(row.config).scene);
    if (!scene || !row.model) continue;
    const bucket = sceneModels.get(scene) ?? new Set<string>();
    bucket.add(row.model.trim());
    sceneModels.set(scene, bucket);
  }
  const tools = new Map<
    string,
    { value: string; label: string; group: string; scenes: Set<string>; vendorLabel?: string; typeLabel?: string }
  >();
  const ensureTool = (key: string, label: string, extra: { group?: string; vendorLabel?: string; typeLabel?: string }) => {
    const value = key.trim().toLowerCase();
    const existing = tools.get(value);
    if (existing) return existing;
    const created = {
      value,
      label: label || frontToolMeta(value)?.label || value,
      group: extra.group ?? "接口方法",
      scenes: new Set<string>(frontScenesForBilling(value, aliases)),
      vendorLabel: extra.vendorLabel,
      typeLabel: extra.typeLabel,
    };
    tools.set(value, created);
    return created;
  };
  for (const method of methodRows) {
    const typeLabel = isApiMethodType(method.type) ? API_METHOD_TYPE_LABELS[method.type] : method.type || "其他";
    const option = ensureTool(method.key, method.name, {
      group: `接口方法 · ${typeLabel}`,
      vendorLabel: vendorLabelForProvider(method.provider),
      typeLabel,
    });
    if (method.apiConfigId) {
      const config = configById.get(method.apiConfigId);
      const scene = config ? str(toRecord(config.config).scene) : "";
      if (scene) option.scenes.add(scene);
    }
  }
  for (const route of routeRows) {
    if (route.status !== 1) continue;
    const method = methodById.get(route.methodId);
    const config = configById.get(route.configId);
    if (!method || !config) continue;
    const typeLabel = isApiMethodType(method.type) ? API_METHOD_TYPE_LABELS[method.type] : method.type || "其他";
    const option = ensureTool(method.key, method.name, {
      group: `接口方法 · ${typeLabel}`,
      vendorLabel: vendorLabelForProvider(method.provider),
      typeLabel,
    });
    const scene = str(toRecord(config.config).scene);
    if (scene) option.scenes.add(scene);
  }
  const typeIndex = (item: BillingToolOption): number => {
    const typeKey = methodRows.find((method) => method.key.toLowerCase() === item.value)?.type ?? "";
    const index = TYPE_ORDER.indexOf(typeKey);
    return index === -1 ? TYPE_ORDER.length : index;
  };
  const toolOptions: BillingToolOption[] = [...tools.values()]
    .map((item) => {
      const models = new Set<string>();
      for (const scene of item.scenes) {
        for (const model of sceneModels.get(scene) ?? []) models.add(model);
      }
      return {
        value: item.value,
        label: item.label,
        group: item.group,
        models: ["all", ...Array.from(models).sort()],
        scenes: Array.from(item.scenes).sort(),
        vendorLabel: item.vendorLabel,
        typeLabel: item.typeLabel,
        isLegacy: false,
      };
    })
    .sort((a, b) => typeIndex(a) - typeIndex(b) || a.value.localeCompare(b.value));

  return {
    tools: toolOptions,
    memberLevels: [{ value: "all", label: "默认（全部会员）", hint: "会员等级差价已并入接口方法定价" }],
    costUnits: COST_UNIT_OPTIONS.map((item) => ({ ...item })),
    resolutions: [...COST_RESOLUTION_OPTIONS],
  };
}

function evaluateStableCost(pricing: CostPricing | undefined, usage: CostUsage): number {
  if (!pricing?.configured) return 0;
  const cents = evaluateCost({ ...pricing, peakMultiplier: 1 }, usage).cents;
  return Math.max(0, Math.round(Number.isFinite(cents) ? cents : 0));
}

function referenceUsageFor(pricing: CostPricing): { usage: CostUsage; label: string } {
  switch (pricing.unit) {
    case "per_second": {
      const resolution =
        pricing.resolutionPrices["720P"] !== undefined
          ? "720P"
          : COST_RESOLUTION_OPTIONS.find((key) => pricing.resolutionPrices[key] !== undefined) ?? "";
      return {
        usage: { seconds: 5, resolution },
        label: resolution ? `${resolution} × 5 秒` : "5 秒",
      };
    }
    case "per_image":
      return { usage: { images: 1 }, label: "1 张" };
    case "per_10k_chars":
      return { usage: { chars: 10_000 }, label: "1 万字符" };
    case "per_minute":
      return { usage: { minutes: 1 }, label: "1 分钟" };
    case "per_1k_tokens":
      return {
        usage: { inputTokens: 1_000, outputTokens: 200 },
        label: "输入 1 千 + 输出 200 Token",
      };
    case "per_1m_tokens":
      return {
        usage: { inputTokens: 100_000, outputTokens: 20_000 },
        label: "输入 10 万 + 输出 2 万 Token",
      };
    case "per_call":
    default:
      return { usage: { units: 1 }, label: "单次" };
  }
}

function buildChannelCostItem(
  row: typeof apiConfigs.$inferSelect,
  method: { key: string; name: string } | undefined,
  openApiMethods: Array<{ key: string; name: string }> = [],
): ChannelCostItem {
  const config = toRecord(row.config);
  const scene = str(config.scene);
  const pricing = readCostPricing(config.params);
  const unitOption = COST_UNIT_OPTIONS.find((item) => item.value === pricing.unit);
  const toolKey = method?.key || sceneToTool(scene);
  const reference = referenceUsageFor(pricing);
  const frontProvider: ChannelCostItem["frontProvider"] =
    scene === "image_generate"
      ? "image"
      : scene === "video_generate" || scene === "video_generate_jimeng"
        ? "video"
        : "";
  const frontScene =
    Boolean(frontProvider) || FRONT_TOOL_CATALOG.some((meta) => meta.scene === scene);
  return {
    id: row.id,
    name: row.name,
    provider: row.provider,
    vendorLabel: vendorLabelForProvider(row.provider),
    scene,
    sceneLabel: apiSceneLabel(scene) || scene || "未分类",
    model: row.model,
    protocol: str(config.protocol),
    endpoint: row.baseUrl,
    status: row.status,
    toolKey,
    toolName: method?.name || frontToolMeta(toolKey)?.label || apiSceneLabel(scene) || toolKey,
    costUnit: pricing.unit,
    costUnitLabel: unitOption?.label ?? pricing.unit,
    priceCents: pricing.priceCents,
    resolutionPrices: pricing.resolutionPrices,
    inputPriceCents: pricing.inputPriceCents,
    outputPriceCents: pricing.outputPriceCents,
    cacheHitInputPriceCents: pricing.cacheHitInputPriceCents,
    peakMultiplier: pricing.peakMultiplier,
    peakRules: {
      timezone: pricing.peakRules.timezone,
      weekdays: [...pricing.peakRules.weekdays],
      windows: pricing.peakRules.windows.map((window) => ({ ...window })),
      holidays: [...pricing.peakRules.holidays],
    },
    configured: pricing.configured,
    summary: summarizeCostPricing(pricing),
    referenceCostCents: pricing.configured ? evaluateStableCost(pricing, reference.usage) : 0,
    referenceLabel: reference.label,
    updateTime: toSeconds(row.updateTime),
    openApiMethods,
    frontProvider,
    frontScene,
  };
}

type MethodRowLite = {
  id: number;
  key: string;
  name: string;
  type: string;
  provider: string;
  apiConfigId: number | null;
  status: number;
  point: number;
  billingMode: string;
  unit: string;
  priceTiers: unknown;
  priceRules: unknown;
  dynamicRules: unknown;
  sort: number;
};

async function loadChannelContext(): Promise<{
  configRows: (typeof apiConfigs.$inferSelect)[];
  methodRows: MethodRowLite[];
  routeRows: { id: number; methodId: number; configId: number; status: number; priority: number }[];
  methodByConfig: Map<number, { key: string; name: string }>;
  methodsByConfig: Map<number, Array<{ key: string; name: string }>>;
}> {
  const [configRows, methodRows, routeRows] = await Promise.all([
    db.select().from(apiConfigs).orderBy(asc(apiConfigs.id)),
    db
      .select({
        id: apiMethods.id,
        key: apiMethods.key,
        name: apiMethods.name,
        type: apiMethods.type,
        provider: apiMethods.provider,
        apiConfigId: apiMethods.apiConfigId,
        status: apiMethods.status,
        point: apiMethods.point,
        billingMode: apiMethods.billingMode,
        unit: apiMethods.unit,
        priceTiers: apiMethods.priceTiers,
        priceRules: apiMethods.priceRules,
        dynamicRules: apiMethods.dynamicRules,
        sort: apiMethods.sort,
      })
      .from(apiMethods)
      .orderBy(asc(apiMethods.sort), asc(apiMethods.id)),
    db
      .select({
        id: apiMethodConfigs.id,
        methodId: apiMethodConfigs.methodId,
        configId: apiMethodConfigs.configId,
        status: apiMethodConfigs.status,
        priority: apiMethodConfigs.priority,
      })
      .from(apiMethodConfigs)
      .orderBy(asc(apiMethodConfigs.priority), asc(apiMethodConfigs.id)),
  ]);

  const methodById = new Map(methodRows.map((row) => [row.id, row]));
  const methodByConfig = new Map<number, { key: string; name: string }>();
  const methodsByConfig = new Map<number, Array<{ key: string; name: string }>>();
  const addConfigMethod = (configId: number, method: MethodRowLite) => {
    const list = methodsByConfig.get(configId) ?? [];
    if (!list.some((item) => item.key === method.key)) {
      list.push({ key: method.key, name: method.name });
    }
    methodsByConfig.set(configId, list);
  };
  for (const method of methodRows) {
    if (method.apiConfigId) {
      addConfigMethod(method.apiConfigId, method);
      const current = methodByConfig.get(method.apiConfigId);
      if (!current) methodByConfig.set(method.apiConfigId, { key: method.key, name: method.name });
    }
  }
  for (const route of routeRows) {
    if (route.status !== 1) continue;
    const method = methodById.get(route.methodId);
    if (!method) continue;
    addConfigMethod(route.configId, method);
    const current = methodByConfig.get(route.configId);
    if (!current || method.apiConfigId === route.configId) {
      methodByConfig.set(route.configId, { key: method.key, name: method.name });
    }
  }
  return { configRows, methodRows, routeRows, methodByConfig, methodsByConfig };
}

export type ChannelCostUpdatePlan = {
  configId: number;
  beforeParams: Record<string, unknown>;
  nextParams: Record<string, unknown>;
  nextConfig: Record<string, unknown>;
  pricing: CostPricing;
  summary: string;
};

type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** 校验并准备渠道成本写入，供统一保存链路与单渠道保存共用。 */
export async function prepareChannelCostUpdate(
  input: Record<string, unknown>,
): Promise<ChannelCostUpdatePlan> {
  const configId = Number(input.configId);
  if (!Number.isInteger(configId) || configId <= 0) throw new Error("上游渠道 ID 错误");
  const pricing = parseCostPricingInput({
    costUnit: input.costUnit ?? input.cost_unit,
    priceCents: input.priceCents ?? input.price_cents,
    resolutionPrices: input.resolutionPrices ?? input.resolution_prices,
    inputPriceCents: input.inputPriceCents ?? input.input_price_cents,
    outputPriceCents: input.outputPriceCents ?? input.output_price_cents,
    cacheHitInputPriceCents:
      input.cacheHitInputPriceCents ?? input.cache_hit_input_price_cents,
    peakMultiplier: input.peakMultiplier ?? input.peak_multiplier,
    peakTimezone: input.peakTimezone ?? input.peak_timezone,
    peakWeekdays: input.peakWeekdays ?? input.peak_weekdays,
    peakWindows: input.peakWindows ?? input.peak_windows,
    peakHolidays: input.peakHolidays ?? input.peak_holidays,
  });

  const [row] = await db.select().from(apiConfigs).where(eq(apiConfigs.id, configId)).limit(1);
  if (!row) throw new Error("上游渠道不存在");
  const config = toRecord(row.config);
  const beforeParams = toRecord(config.params);
  const nextParams = mergeCostPricingParams(beforeParams, pricing);
  const nextConfig = { ...config, params: nextParams };

  return {
    configId,
    beforeParams,
    nextParams,
    nextConfig,
    pricing,
    summary: summarizeCostPricing(pricing),
  };
}

export async function applyChannelCostUpdate(
  tx: DbTransaction,
  plan: ChannelCostUpdatePlan,
) {
  const [updated] = await tx
    .update(apiConfigs)
    .set({ config: plan.nextConfig, updateTime: new Date() })
    .where(eq(apiConfigs.id, plan.configId))
    .returning();
  if (!updated) throw new Error("保存成本配置失败");

  return {
    id: plan.configId,
    pricing: costPricingInputOf(plan.pricing),
    summary: plan.summary,
  };
}

/** 后台保存上游渠道成本配置：价格写入 config.params，保留适配器参数。 */
export async function updateChannelCost(
  adminId: string,
  input: Record<string, unknown>,
) {
  const plan = await prepareChannelCostUpdate(input);
  const result = await db.transaction((tx) => applyChannelCostUpdate(tx, plan));

  await recordAudit({
    adminId,
    action: "billing.channel_cost.update",
    targetType: "api_config",
    targetId: String(plan.configId),
    before: {
      params: plan.beforeParams,
      summary: summarizeCostPricing(readCostPricing(plan.beforeParams)),
    },
    after: {
      pricing: costPricingInputOf(plan.pricing),
      params: plan.nextParams,
      summary: plan.summary,
    },
  });

  return result;
}

function stableMethodPoints(pricing: MethodPricing, usage: CostUsage): number {
  const { basePointsRaw } = methodBasePoints(pricing, usage);
  return Math.max(0, Math.round(basePointsRaw * 100) / 100);
}

function scenarioUsageFor(mode: MethodPricing["mode"], resolution?: string): { usage: CostUsage; label: string } {
  switch (mode) {
    case "per_second":
      return { usage: { seconds: 5, resolution }, label: resolution ? `${resolution} × 5 秒` : "5 秒" };
    case "per_image":
      return { usage: { images: 1, units: 1, unitLabel: "image", resolution }, label: resolution ? `${resolution} × 1 张` : "1 张" };
    case "per_minute":
      return { usage: { minutes: 1, resolution }, label: resolution ? `${resolution} × 1 分钟` : "1 分钟" };
    case "per_10k_chars":
      return { usage: { chars: 10_000, resolution }, label: resolution ? `${resolution} × 1 万字符` : "1 万字符" };
    case "per_1k_tokens":
      return {
        usage: { inputTokens: 1_000, outputTokens: 200, resolution },
        label: resolution ? `${resolution} × 输入 1 千 + 输出 200 Token` : "输入 1 千 + 输出 200 Token",
      };
    case "per_1m_tokens":
      return {
        usage: { inputTokens: 100_000, outputTokens: 20_000, resolution },
        label: resolution ? `${resolution} × 输入 10 万 + 输出 2 万 Token` : "输入 10 万 + 输出 2 万 Token",
      };
    case "per_call":
    default:
      return { usage: { units: 1, resolution }, label: resolution ? `${resolution} × 单次` : "单次" };
  }
}

function buildMethodScenarios(input: {
  pricing: MethodPricing;
  pointValueCents: number;
  channelPricing?: CostPricing;
}): BillingMethodScenario[] {
  const { pricing, pointValueCents, channelPricing } = input;
  const makeScenario = (
    key: string,
    label: string,
    usage: CostUsage,
    resolution?: string,
  ): BillingMethodScenario => {
    const points = stableMethodPoints(pricing, usage);
    const revenueCents = Math.round(points * pointValueCents);
    const costConfigured = Boolean(channelPricing?.configured);
    const costCents = costConfigured ? evaluateStableCost(channelPricing, usage) : 0;
    const profitCents = revenueCents - costCents;
    return {
      key,
      label,
      resolution,
      points,
      revenueCents,
      costConfigured,
      costCents,
      profitCents,
      marginBp:
        costConfigured && revenueCents > 0
          ? Math.round((profitCents / revenueCents) * 10_000)
          : null,
    };
  };

  const keys = new Set<string>([
    ...Object.keys(pricing.priceTiers),
    ...(pricing.mode === "per_second" || channelPricing?.unit === "per_second"
      ? Object.keys(channelPricing?.resolutionPrices ?? {})
      : []),
  ]);
  if (keys.size > 0) {
    const ordered = [
      ...COST_RESOLUTION_OPTIONS.filter((key) => keys.has(key)),
      ...[...keys].filter((key) => !(COST_RESOLUTION_OPTIONS as readonly string[]).includes(key)),
    ];
    return ordered.map((resolution) => {
      const { usage, label } = scenarioUsageFor(pricing.mode, resolution);
      return makeScenario(`${pricing.mode}-${resolution}`, label, usage, resolution);
    });
  }
  const { usage, label } = scenarioUsageFor(pricing.mode);
  return [makeScenario(pricing.mode, label, usage)];
}

function buildMethodEconomics(
  context: Awaited<ReturnType<typeof loadChannelContext>>,
  channels: ChannelCostItem[],
  pointValueCents: number,
  frontToolsByMethod: Map<string, Array<{ key: string; label: string; group: string }>>,
  aliases: Record<string, string>,
): BillingMethodEconomics[] {
  const channelById = new Map(channels.map((item) => [item.id, item]));
  const configById = new Map(context.configRows.map((row) => [row.id, row]));
  const pricingByConfigId = new Map<number, CostPricing>();
  for (const row of context.configRows) {
    pricingByConfigId.set(row.id, readCostPricing(toRecord(row.config).params));
  }

  return context.methodRows.map((method) => {
    const enabledRoutes = context.routeRows
      .filter((route) => route.methodId === method.id && route.status === 1)
      .sort((a, b) => a.priority - b.priority || a.id - b.id);
    const configIds: number[] = [];
    const seen = new Set<number>();
    for (const route of enabledRoutes) {
      if (seen.has(route.configId)) continue;
      seen.add(route.configId);
      configIds.push(route.configId);
    }
    if (method.apiConfigId && !seen.has(method.apiConfigId)) {
      seen.add(method.apiConfigId);
      configIds.push(method.apiConfigId);
    }
    if (!configIds.length) {
      const scenes = new Set(frontScenesForBilling(method.key, aliases));
      for (const channel of channels) {
        if (channel.toolKey === method.key || (channel.scene && scenes.has(channel.scene))) {
          if (!seen.has(channel.id)) {
            seen.add(channel.id);
            configIds.push(channel.id);
          }
        }
      }
    }

    const methodChannels: BillingMethodChannel[] = configIds
      .map((configId, index) => {
        const channel = channelById.get(configId);
        const route = enabledRoutes.find((item) => item.configId === configId);
        if (!channel) return null;
        const built: BillingMethodChannel = {
          configId,
          name: channel.name,
          provider: channel.provider,
          vendorLabel: channel.vendorLabel,
          model: channel.model,
          scene: channel.scene,
          priority: route?.priority ?? index,
          status: channel.status,
          enabled: channel.status === 1,
          costConfigured: channel.configured,
          costUnit: channel.costUnit,
          costUnitLabel: channel.costUnitLabel,
          costSummary: channel.summary,
          referenceCostCents: channel.referenceCostCents,
          referenceLabel: channel.referenceLabel,
        };
        return built;
      })
      .filter((item): item is BillingMethodChannel => Boolean(item));

    const pricing = methodPricingFromRow(method);
    const dynamicSummary = billingDynamicRulesActive(pricing.dynamicRules)
      ? summarizeBillingDynamicRules(pricing.dynamicRules)
      : "固定扣点";
    const primaryChannel = methodChannels[0];
    const channelPricing = primaryChannel ? pricingByConfigId.get(primaryChannel.configId) : undefined;
    const scenarios = buildMethodScenarios({
      pricing,
      pointValueCents,
      channelPricing,
    });
    const primaryScenario = scenarios[0];
    const revenueCents =
      primaryScenario?.revenueCents ?? Math.round(pricing.point * pointValueCents);
    const costConfigured = Boolean(primaryScenario?.costConfigured);
    const costCents = costConfigured ? (primaryScenario?.costCents ?? 0) : 0;
    const profitCents = revenueCents - costCents;
    const marginBp =
      costConfigured && revenueCents > 0
        ? Math.round((profitCents / revenueCents) * 10_000)
        : null;
    const directVendor = method.provider ? vendorLabelForProvider(method.provider) : "";
    const vendorLabels = Array.from(
      new Set(
        [directVendor, ...methodChannels.map((item) => item.vendorLabel)].filter(Boolean),
      ),
    );
    const vendorLabel = directVendor || vendorLabels[0] || "未绑定厂商";
    const typeLabel = isApiMethodType(method.type)
      ? API_METHOD_TYPE_LABELS[method.type]
      : method.type || "其他";

    return {
      id: method.id,
      key: method.key,
      name: method.name,
      type: method.type,
      typeLabel,
      status: method.status,
      enabled: method.status === 1,
      provider: method.provider,
      vendorLabel,
      vendorLabels,
      points: pricing.point,
      pointsSource: "method" as const,
      matrixId: null,
      memberLevel: "all",
      billingMode: pricing.mode,
      billingModeLabel: isApiMethodBillingMode(pricing.mode)
        ? API_METHOD_BILLING_MODE_LABELS[pricing.mode]
        : pricing.mode,
      unit: pricing.unit,
      priceRules: pricing.priceRules,
      priceTiers: pricing.priceTiers,
      dynamicRules: pricing.dynamicRules,
      priceTierSummary: summarizeBillingPriceTiers(pricing.point, pricing.priceTiers),
      dynamicSummary,
      pricingSummary: summarizeMethodPricing(pricing),
      revenueCents,
      costConfigured,
      costCents,
      profitCents,
      marginBp,
      costSummary: primaryChannel?.costSummary ?? (configById.size ? "未绑定上游渠道" : "未配置上游渠道"),
      referenceLabel: primaryScenario?.label ?? primaryChannel?.referenceLabel ?? "单次",
      channels: methodChannels,
      scenarios,
      frontTools: frontToolsByMethod.get(method.key.trim().toLowerCase()) ?? [],
    };
  });
}

function buildFrontToolsByMethod(
  methods: MethodRowLite[],
  aliases: Record<string, string>,
): Map<string, Array<{ key: string; label: string; group: string }>> {
  const enabledKeys = new Set(
    methods.filter((method) => method.status === 1).map((method) => method.key.trim().toLowerCase()),
  );
  const map = new Map<string, Array<{ key: string; label: string; group: string }>>();
  const seen = new Set<string>();
  const apply = (tool: string, label: string, group: string) => {
    const key = tool.trim().toLowerCase();
    if (!key || seen.has(`${key}:${group}`)) return;
    const target = resolveFrontToolMethodKey(key, aliases);
    if (!target || !enabledKeys.has(target)) return;
    seen.add(`${key}:${group}`);
    const list = map.get(target) ?? [];
    list.push({ key, label, group });
    map.set(target, list);
  };
  for (const meta of FRONT_TOOL_CATALOG) {
    apply(meta.tool, meta.label, meta.group);
  }
  for (const tool of Object.keys(aliases)) {
    if (frontToolMeta(tool)) continue;
    apply(tool, tool, "reverse");
  }
  return map;
}

function loadChannelItems(
  context: Awaited<ReturnType<typeof loadChannelContext>>,
): ChannelCostItem[] {
  return context.configRows
    .map((row) =>
      buildChannelCostItem(
        row,
        context.methodByConfig.get(row.id),
        context.methodsByConfig.get(row.id) ?? [],
      ),
    )
    .sort((a, b) => a.scene.localeCompare(b.scene) || a.id - b.id);
}

/** 计费项与上游渠道统一总览：扣点、使用范围、渠道成本与参考利润。 */
export async function billingMatrixOverview(): Promise<BillingMatrixOverview> {
  const [{ pointValueCents, packageCount }, channelContext, aliases, toolMappings] =
    await Promise.all([
      resolvePointValueCents(),
      loadChannelContext(),
      loadFrontToolMethodAliases(),
      listFrontToolMappingOptions(),
    ]);

  const channels = loadChannelItems(channelContext);
  const frontToolsByMethod = buildFrontToolsByMethod(channelContext.methodRows, aliases);

  return {
    pointValueCents,
    packageCount,
    warning:
      pointValueCents > 0
        ? "扣点在计费项中配置；成本由上游渠道维护，利润为参考估算（不含峰时倍率与缓存折扣）。"
        : "未获取到有效会员套餐价格，点值与毛利暂按 0 展示；请先在「会员套餐」配置在售套餐。",
    channels,
    methods: buildMethodEconomics(
      channelContext,
      channels,
      pointValueCents,
      frontToolsByMethod,
      aliases,
    ),
    options: buildOverviewOptions(
      channelContext.configRows,
      channelContext.methodRows,
      channelContext.routeRows,
      aliases,
    ),
    toolMappings,
  };
}

export const LEGACY_BILLING_MATRIX_MESSAGE =
  "旧版计费矩阵已退役，请统一在「接口方法」中配置扣点与动态规则";
