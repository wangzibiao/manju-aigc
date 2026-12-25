import { asc, eq } from "drizzle-orm";

import {
  apiMethodBillingUnitFor,
  type ApiMethodBillingMode,
} from "@/lib/api-method-catalog";
import {
  cloneBillingDynamicRules,
  defaultBillingDynamicRules,
  type BillingDynamicRules,
  type BillingPriceTiers,
} from "@/server/billing-dynamic";
import type { CostUsage } from "@/server/cost-pricing";
import { apiMethods, db, siteSettings } from "@/server/db";
import { recordAudit } from "@/server/audit";
import {
  methodBasePoints,
  methodPricingFromRow,
  normalizeMethodPriceRules,
  type MethodPriceRules,
  type MethodPricing,
} from "@/server/method-pricing";
import { getOperationManifest } from "@/server/registry/manifests";

/**
 * 前台功能扣点统一解析：页面展示（/api/front/billing/costs）与实际扣点共用同一套接口方法定价，
 * 避免「页面显示 N 点、实际扣 M 点」。
 */

export type FrontToolMeta = {
  tool: string;
  label: string;
  scene: string;
  fallback: number;
  group: "reverse" | "generation" | "ai" | "system";
  /** 显式默认计费项：每个前台工具都必须声明，不再依赖同名计费项隐式命中。 */
  defaultMethodKey: string;
};

export const FRONT_TOOL_CATALOG: FrontToolMeta[] = [
  { tool: "video_script_reverse", label: "视频脚本反推", scene: "video_script_reverse", fallback: 20, group: "reverse", defaultMethodKey: "copy_generate" },
  { tool: "talking_video_reverse", label: "口播视频反推", scene: "talking_video_reverse", fallback: 20, group: "reverse", defaultMethodKey: "copy_generate" },
  { tool: "dance_action_reverse", label: "舞蹈动作反推", scene: "dance_action_reverse", fallback: 20, group: "reverse", defaultMethodKey: "copy_generate" },
  { tool: "drama_script_reverse", label: "短剧脚本反推", scene: "drama_script_reverse", fallback: 20, group: "reverse", defaultMethodKey: "copy_generate" },
  { tool: "commerce_video_reverse", label: "带货视频反推", scene: "commerce_video_reverse", fallback: 20, group: "reverse", defaultMethodKey: "copy_generate" },
  { tool: "script", label: "脚本反推", scene: "script", fallback: 20, group: "reverse", defaultMethodKey: "copy_generate" },
  { tool: "image_prompt", label: "图片提示词反推", scene: "image_prompt", fallback: 4, group: "reverse", defaultMethodKey: "vision_analyze" },
  { tool: "image_extract", label: "图片文案提取", scene: "image_extract", fallback: 4, group: "reverse", defaultMethodKey: "vision_analyze" },
  { tool: "video_prompt", label: "视频提示词反推", scene: "video_prompt", fallback: 8, group: "reverse", defaultMethodKey: "copy_generate" },
  { tool: "video_extract", label: "视频文案提取", scene: "video_extract", fallback: 8, group: "reverse", defaultMethodKey: "copy_generate" },
  { tool: "audio_extract", label: "音频提取转写", scene: "audio_extract", fallback: 4, group: "reverse", defaultMethodKey: "asr_transcribe" },
  { tool: "rewrite", label: "爆款改写", scene: "rewrite", fallback: 6, group: "reverse", defaultMethodKey: "copy_generate" },
  { tool: "commerce_script", label: "电商带货脚本", scene: "commerce_script", fallback: 8, group: "reverse", defaultMethodKey: "copy_generate" },
  { tool: "seeding_article", label: "种草文章", scene: "seeding_article", fallback: 8, group: "reverse", defaultMethodKey: "copy_generate" },
  { tool: "video_generate", label: "视频生成", scene: "video_generate", fallback: 60, group: "generation", defaultMethodKey: "video_generate" },
  { tool: "image_generate", label: "图片生成", scene: "image_generate", fallback: 8, group: "generation", defaultMethodKey: "image_generate" },
  { tool: "image_swap", label: "AI一键换装", scene: "image_swap", fallback: 10, group: "generation", defaultMethodKey: "image_generate" },
  { tool: "item_replace", label: "AI物品替换", scene: "item_replace", fallback: 10, group: "generation", defaultMethodKey: "image_generate" },
  { tool: "ecom_gallery", label: "电商套图", scene: "ecom_gallery", fallback: 12, group: "generation", defaultMethodKey: "image_generate" },
  { tool: "ecom_plan", label: "电商视觉方案", scene: "ecom_plan", fallback: 10, group: "generation", defaultMethodKey: "copy_generate" },
  { tool: "viral_replica", label: "爆款复刻", scene: "viral_replica", fallback: 60, group: "generation", defaultMethodKey: "video_generate" },
  { tool: "copy_generate", label: "文案生成", scene: "copy_generate", fallback: 10, group: "ai", defaultMethodKey: "copy_generate" },
  { tool: "vision_analyze", label: "视觉理解", scene: "vision_analyze", fallback: 10, group: "ai", defaultMethodKey: "vision_analyze" },
  { tool: "asr_transcribe", label: "音频转写", scene: "asr_transcribe", fallback: 10, group: "ai", defaultMethodKey: "asr_transcribe" },
  { tool: "link_parse", label: "链接解析", scene: "link_parse", fallback: 5, group: "ai", defaultMethodKey: "link_parse" },
  { tool: "tts_generate", label: "语音合成", scene: "tts_generate", fallback: 10, group: "ai", defaultMethodKey: "tts_generate" },
  { tool: "product_analysis", label: "商品信息分析", scene: "product_analysis", fallback: 10, group: "ai", defaultMethodKey: "copy_generate" },
  { tool: "refine", label: "提示词优化", scene: "refine", fallback: 10, group: "reverse", defaultMethodKey: "copy_generate" },
  { tool: "default", label: "默认兜底", scene: "default", fallback: 1, group: "system", defaultMethodKey: "default" },
];

const CATALOG_BY_TOOL = new Map(FRONT_TOOL_CATALOG.map((item) => [item.tool, item]));

export type MethodBillingRow = typeof apiMethods.$inferSelect;
/** @deprecated 兼容旧导入名，现为接口方法行。 */
export type BillingMatrixRow = MethodBillingRow;

export function frontToolMeta(tool: string): FrontToolMeta | undefined {
  return CATALOG_BY_TOOL.get(tool.trim().toLowerCase());
}

/**
 * 生成入口场景 → 前台计费键（显式声明）。
 * 注意 ecom_plan 存在两种语境：方案文案按工具映射 ecom_plan→copy_generate 计费，
 * 方案卡图生成显式按 image_generate 计费。
 */
export const GENERATION_SCENE_BILLING_KEYS: Record<string, string> = {
  video_generate: "video_generate",
  video_generate_jimeng: "video_generate",
  viral_replica: "viral_replica",
  image_generate: "image_generate",
  image_swap: "image_swap",
  item_replace: "item_replace",
  ecom_gallery: "ecom_gallery",
  ecom_plan: "image_generate",
};

export function generationSceneBillingKey(scene: string): string | undefined {
  const key = normalizeKey(scene);
  return key ? GENERATION_SCENE_BILLING_KEYS[key] : undefined;
}

/** 生成接口场景 → 前台计费键；未显式列出的场景按生成类型走默认计费键。 */
export function generationToolFor(type: "image" | "video", scene?: string): string {
  const key = normalizeKey(scene ?? "");
  const explicit = key ? GENERATION_SCENE_BILLING_KEYS[key] : undefined;
  if (explicit) return explicit;
  return type === "video" ? "video_generate" : "image_generate";
}

/** 全部前台工具与计费项的显式默认映射（含直接同名工具）。 */
export const FRONT_TOOL_DEFAULT_MAPPING: Record<string, string> = Object.fromEntries(
  FRONT_TOOL_CATALOG.map((meta) => [meta.tool, meta.defaultMethodKey]),
);

/** @deprecated 旧导入名，等同于显式默认映射 FRONT_TOOL_DEFAULT_MAPPING。 */
export const FRONT_TOOL_METHOD_ALIASES = FRONT_TOOL_DEFAULT_MAPPING;

export const FRONT_TOOL_ALIAS_SETTING_KEY = "billing.front_tool_method_aliases";
const ALIAS_CACHE_MS = 10_000;
let aliasCache: { at: number; value: Record<string, string> } | null = null;
let currentAliases: Record<string, string> = { ...FRONT_TOOL_DEFAULT_MAPPING };

function normalizeAliasMap(value: unknown): Record<string, string | null> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, string | null> = {};
  for (const [rawKey, rawTarget] of Object.entries(value as Record<string, unknown>)) {
    const key = normalizeKey(rawKey);
    if (!key) continue;
    if (rawTarget === null) {
      result[key] = null;
      continue;
    }
    if (typeof rawTarget !== "string") continue;
    const target = normalizeKey(rawTarget);
    result[key] = target || null;
  }
  return result;
}

function parseStoredAliases(value: string | undefined): Record<string, string | null> {
  if (!value) return {};
  try {
    return normalizeAliasMap(JSON.parse(value));
  } catch {
    return {};
  }
}

export function mergeFrontToolAliases(
  overrides: Record<string, string | null>,
): Record<string, string> {
  const merged: Record<string, string> = { ...FRONT_TOOL_DEFAULT_MAPPING };
  for (const [key, target] of Object.entries(overrides)) {
    if (target === null) delete merged[key];
    else merged[key] = target;
  }
  return merged;
}

/** 读取生效的前台工具→计费项映射（默认映射叠加后台配置），短缓存避免每次请求都读库。 */
export async function loadFrontToolMethodAliases(): Promise<Record<string, string>> {
  if (aliasCache && Date.now() - aliasCache.at < ALIAS_CACHE_MS) {
    return aliasCache.value;
  }
  try {
    const [row] = await db
      .select({ value: siteSettings.value })
      .from(siteSettings)
      .where(eq(siteSettings.key, FRONT_TOOL_ALIAS_SETTING_KEY))
      .limit(1);
    const value = mergeFrontToolAliases(parseStoredAliases(row?.value));
    aliasCache = { at: Date.now(), value };
    currentAliases = value;
    return value;
  } catch {
    return aliasCache?.value ?? currentAliases;
  }
}

export function methodAliasForTool(
  tool: string,
  aliases: Record<string, string> = currentAliases,
): string | null {
  const key = normalizeKey(tool);
  const alias = aliases[key];
  return alias && alias !== key ? alias : null;
}

/**
 * 前台工具/操作 → 目标计费项 key 的统一显式解析：
 * 1) 显式映射表（默认映射 + 后台覆盖）优先，含直接同名工具；
 * 2) 未登记的 manifest 操作按 manifest.pricing.tool 再走映射表；
 * 3) 其余保持自身 key，按同名计费项或目录兜底点解析。
 */
export function resolveFrontToolMethodKey(
  tool: string,
  aliases: Record<string, string> = currentAliases,
): string {
  const key = normalizeKey(tool);
  if (!key) return "";
  const mapped = aliases[key];
  if (mapped) return normalizeKey(mapped);
  const manifest = getOperationManifest(key);
  if (manifest?.pricing?.mode === "points") {
    const manifestTool = normalizeKey(manifest.pricing.tool);
    return normalizeKey(aliases[manifestTool] ?? manifestTool);
  }
  return key;
}

export function methodKeyForTool(
  tool: string,
  aliases: Record<string, string> = currentAliases,
): string {
  return resolveFrontToolMethodKey(tool, aliases);
}

function normalizeKey(value: string): string {
  return value.trim().toLowerCase();
}

/** 只按显式映射后的目标计费项命中启用行，不再让同名计费项隐式抢占映射。 */
export function pickBillingRow(
  rows: MethodBillingRow[],
  tool: string,
  aliases: Record<string, string> = currentAliases,
): MethodBillingRow | null {
  const key = normalizeKey(tool);
  const target = resolveFrontToolMethodKey(key, aliases);
  if (!target) return null;
  const enabled = rows.filter((row) => row.status === 1);
  return enabled.find((row) => normalizeKey(row.key) === target) ?? null;
}

/** 某个计费项/工具当前承接的前台场景（由显式映射反推，供总览选项与渠道兜底匹配）。 */
export function frontScenesForBilling(
  tool: string,
  aliases: Record<string, string> = currentAliases,
): string[] {
  const key = normalizeKey(tool);
  if (!key) return [];
  const target = resolveFrontToolMethodKey(key, aliases);
  const scenes = new Set<string>();
  for (const meta of FRONT_TOOL_CATALOG) {
    if (resolveFrontToolMethodKey(meta.tool, aliases) === target) scenes.add(meta.scene);
  }
  for (const [scene, billingKey] of Object.entries(GENERATION_SCENE_BILLING_KEYS)) {
    if (resolveFrontToolMethodKey(billingKey, aliases) === target) scenes.add(scene);
  }
  if (target === key) scenes.add(key);
  return Array.from(scenes)
    .filter(Boolean)
    .sort();
}

export type ResolvedToolBilling = {
  points: number;
  source: "method" | "fallback";
  dynamicRules: BillingDynamicRules;
  priceTiers: BillingPriceTiers;
  priceRules: MethodPriceRules;
  pricing: MethodPricing | null;
  methodKey: string;
  methodName: string;
};

function fallbackPricing(tool: string, points: number): MethodPricing {
  const mode: ApiMethodBillingMode = "per_call";
  return {
    key: normalizeKey(tool),
    mode,
    unit: apiMethodBillingUnitFor(mode),
    point: Math.max(0, Math.round(points)),
    priceTiers: {},
    priceRules: { inputPoint: 0, outputPoint: 0 },
    dynamicRules: defaultBillingDynamicRules(),
  };
}

export function pricingForTool(
  rows: MethodBillingRow[],
  tool: string,
  aliases: Record<string, string> = currentAliases,
): { pricing: MethodPricing; source: "method" | "fallback"; methodKey: string; methodName: string } {
  const row = pickBillingRow(rows, tool, aliases);
  if (row) {
    return {
      pricing: methodPricingFromRow(row),
      source: "method",
      methodKey: row.key,
      methodName: row.name,
    };
  }
  const meta = frontToolMeta(tool);
  const fallback = meta?.fallback ?? CATALOG_BY_TOOL.get("default")?.fallback ?? 0;
  return {
    pricing: fallbackPricing(tool, fallback),
    source: "fallback",
    methodKey: normalizeKey(tool),
    methodName: meta?.label ?? normalizeKey(tool),
  };
}

/** 解析工具生效的接口方法定价（未配置时按目录兜底点数）。 */
export function resolveToolBillingRow(
  rows: MethodBillingRow[],
  tool: string,
  aliases: Record<string, string> = currentAliases,
): ResolvedToolBilling {
  const row = pickBillingRow(rows, tool, aliases);
  if (row) {
    const pricing = methodPricingFromRow(row);
    return {
      points: pricing.point,
      source: "method",
      dynamicRules: cloneBillingDynamicRules(pricing.dynamicRules),
      priceTiers: pricing.priceTiers,
      priceRules: pricing.priceRules,
      pricing,
      methodKey: row.key,
      methodName: row.name,
    };
  }
  const meta = frontToolMeta(tool);
  const fallback = meta?.fallback ?? CATALOG_BY_TOOL.get("default")?.fallback ?? 0;
  const pricing = fallbackPricing(tool, fallback);
  return {
    points: pricing.point,
    source: "fallback",
    dynamicRules: cloneBillingDynamicRules(pricing.dynamicRules),
    priceTiers: {},
    priceRules: normalizeMethodPriceRules({}),
    pricing,
    methodKey: normalizeKey(tool),
    methodName: meta?.label ?? normalizeKey(tool),
  };
}

export function resolveToolPoints(
  rows: MethodBillingRow[],
  tool: string,
  aliases: Record<string, string> = currentAliases,
): { points: number; source: "method" | "fallback" } {
  const resolved = resolveToolBillingRow(rows, tool, aliases);
  return { points: resolved.points, source: resolved.source };
}

export async function loadEnabledBillingRows(): Promise<MethodBillingRow[]> {
  return db
    .select()
    .from(apiMethods)
    .where(eq(apiMethods.status, 1))
    .orderBy(asc(apiMethods.id));
}

/** 前台各工具生效点数（含兜底与别名），用于 /api/front/billing/costs 与自动扣点。 */
export async function loadFrontBillingPoints(): Promise<Record<string, number>> {
  const [rows, aliases] = await Promise.all([
    loadEnabledBillingRows(),
    loadFrontToolMethodAliases(),
  ]);
  const costs: Record<string, number> = {};
  const apply = (key: string, resolved: ResolvedToolBilling) => {
    costs[key] = resolved.points;
    for (const [resolution, points] of Object.entries(resolved.priceTiers)) {
      if (points > 0) costs[`${key}@${resolution}`] = points;
    }
  };
  for (const meta of FRONT_TOOL_CATALOG) {
    apply(meta.tool, resolveToolBillingRow(rows, meta.tool, aliases));
  }
  for (const row of rows) {
    const key = normalizeKey(row.key);
    if (!key || costs[key] !== undefined) continue;
    apply(key, resolveToolBillingRow(rows, key, aliases));
  }
  for (const key of Object.keys(aliases)) {
    if (costs[key] !== undefined) continue;
    apply(key, resolveToolBillingRow(rows, key, aliases));
  }
  return costs;
}

export type ResolvedBilling = {
  /** 本次请求的基础扣点（已按计价单位/分辨率/用量换算，未叠加动态倍率）。 */
  points: number;
  scene: string;
  tool: string;
  remark: string;
  /** 扣点动态规则；固定扣点时为默认关闭规则。 */
  dynamicRules: BillingDynamicRules;
  /** 接口方法定价快照，用于预扣与按实际用量结算。 */
  pricing: MethodPricing;
  /** 创建请求时已知的用量（分辨率/时长/张数等）。 */
  usage: CostUsage;
};

function buildResolved(input: {
  tool: string;
  scene: string;
  treatment: ReturnType<typeof resolveToolBillingRow>;
  usage: CostUsage;
  remark: string;
}): ResolvedBilling | undefined {
  const pricing = input.treatment.pricing;
  if (!pricing) return undefined;
  const { basePointsRaw } = methodBasePoints(pricing, input.usage);
  const points = Math.round(basePointsRaw * 1_000_000) / 1_000_000;
  if (points <= 0) return undefined;
  return {
    points,
    scene: input.scene,
    tool: input.tool,
    remark: input.remark,
    dynamicRules: cloneBillingDynamicRules(pricing.dynamicRules),
    pricing,
    usage: input.usage,
  };
}

/**
 * 前台直接生成（含换装/物品替换/电商套图）自动扣点。
 * 只有命中真实上游渠道时 createGeneration 才会使用 billing，本地占位不扣点。
 */
export async function resolveGenerationBilling(input: {
  type: "image" | "video";
  scene?: string;
  resolution?: string;
  duration?: number;
  count?: number;
  remark?: string;
}): Promise<ResolvedBilling | undefined> {
  const tool = generationToolFor(input.type, input.scene);
  const [rows, aliases] = await Promise.all([
    loadEnabledBillingRows(),
    loadFrontToolMethodAliases(),
  ]);
  const treatment = resolveToolBillingRow(rows, tool, aliases);
  const usage: CostUsage = {
    resolution: input.resolution,
    seconds: input.duration,
    images: input.type === "image" ? input.count : undefined,
    units: input.type === "image" ? input.count : input.duration,
    unitLabel: input.type === "image" ? "image" : "second",
  };
  const sceneLabel = frontToolMeta(input.scene ?? "")?.label ?? frontToolMeta(tool)?.label ?? tool;
  return buildResolved({
    tool: treatment.methodKey,
    scene: treatment.methodKey,
    treatment,
    usage,
    remark: input.remark ?? `生成消耗 · ${sceneLabel}`,
  });
}

/** 反推/解析入口计费：所有操作统一走显式映射表，展示与扣点同源。 */
export async function resolveReverseBilling(
  operation: string,
  remark?: string,
): Promise<ResolvedBilling | undefined> {
  const rawKey = operation.trim().toLowerCase() || "script";
  const [rows, aliases] = await Promise.all([
    loadEnabledBillingRows(),
    loadFrontToolMethodAliases(),
  ]);
  const treatment = resolveToolBillingRow(rows, rawKey, aliases);
  const label =
    getOperationManifest(rawKey)?.name ?? frontToolMeta(rawKey)?.label ?? treatment.methodName ?? rawKey;
  return buildResolved({
    tool: treatment.methodKey,
    scene: treatment.methodKey,
    treatment,
    usage: { units: 1, unitLabel: "call" },
    remark: remark ?? `内容解析 · ${label}`,
  });
}

/** 其他同步工具入口（方案生成、商品分析、提示词优化等）计费。 */
export async function resolveToolBilling(
  tool: string,
  options: { remark?: string; label?: string } = {},
): Promise<ResolvedBilling | undefined> {
  const key = tool.trim().toLowerCase();
  if (!key) return undefined;
  const [rows, aliases] = await Promise.all([
    loadEnabledBillingRows(),
    loadFrontToolMethodAliases(),
  ]);
  const treatment = resolveToolBillingRow(rows, key, aliases);
  const label = options.label ?? frontToolMeta(key)?.label ?? key;
  return buildResolved({
    tool: treatment.methodKey,
    scene: treatment.methodKey,
    treatment,
    usage: { units: 1, unitLabel: "call" },
    remark: options.remark ?? `功能消耗 · ${label}`,
  });
}

/** 按场景读取接口方法动态规则，供未显式携带规则的生成任务入口按峰时预扣。 */
export async function resolveDynamicRulesForScene(scene: string): Promise<BillingDynamicRules> {
  const key = scene.trim().toLowerCase();
  if (!key) return defaultBillingDynamicRules();
  try {
    const [rows, aliases] = await Promise.all([
      loadEnabledBillingRows(),
      loadFrontToolMethodAliases(),
    ]);
    return cloneBillingDynamicRules(resolveToolBillingRow(rows, key, aliases).dynamicRules);
  } catch {
    return defaultBillingDynamicRules();
  }
}

export type FrontToolMappingOption = {
  key: string;
  label: string;
  group: string;
  targetMethodKey: string;
  defaultMethodKey: string;
  customized: boolean;
  options: Array<{ key: string; name: string; enabled: boolean }>;
};

/** 后台配置视图：列出全部前台工具（含直接同名计费项）及其显式默认/当前映射。 */
export async function listFrontToolMappingOptions(): Promise<FrontToolMappingOption[]> {
  const [rows, aliases] = await Promise.all([
    db.select().from(apiMethods).orderBy(asc(apiMethods.sort), asc(apiMethods.id)),
    loadFrontToolMethodAliases(),
  ]);
  const options = rows
    .map((row) => ({ key: normalizeKey(row.key), name: row.name, enabled: row.status === 1 }))
    .sort((a, b) => a.key.localeCompare(b.key));
  const toolKeys = new Set<string>(FRONT_TOOL_CATALOG.map((meta) => meta.tool));
  for (const key of Object.keys(aliases)) {
    if (!CATALOG_BY_TOOL.has(key)) toolKeys.add(key);
  }
  return [...toolKeys]
    .map((key) => {
      const meta = frontToolMeta(key);
      const defaultMethodKey = FRONT_TOOL_DEFAULT_MAPPING[key] ?? key;
      const targetMethodKey = methodKeyForTool(key, aliases) || key;
      return {
        key,
        label: meta?.label ?? key,
        group: meta?.group ?? "reverse",
        targetMethodKey,
        defaultMethodKey,
        customized: targetMethodKey !== defaultMethodKey,
        options,
      };
    })
    .sort((a, b) => a.group.localeCompare(b.group) || a.key.localeCompare(b.key));
}

/** 保存前台工具→计费项映射：只存相对显式默认映射的差异，未涉及的工具继续跟随默认。 */
export async function saveFrontToolMethodMappings(
  adminId: string,
  input: { mappings: Record<string, string | null> },
): Promise<{ aliases: Record<string, string>; overrides: Record<string, string | null> }> {
  const rows = await db
    .select({ key: apiMethods.key, name: apiMethods.name })
    .from(apiMethods)
    .orderBy(asc(apiMethods.id));
  const methodByKey = new Map(rows.map((row) => [normalizeKey(row.key), row]));
  const incoming = normalizeAliasMap(input.mappings);
  const before = await loadFrontToolMethodAliases();
  const [beforeRow] = await db
    .select({ value: siteSettings.value })
    .from(siteSettings)
    .where(eq(siteSettings.key, FRONT_TOOL_ALIAS_SETTING_KEY))
    .limit(1);
  const beforeOverrides = parseStoredAliases(beforeRow?.value);
  const overrides: Record<string, string | null> = {};
  for (const [rawKey, rawTarget] of Object.entries(incoming)) {
    const key = normalizeKey(rawKey);
    if (!key) continue;
    const defaultTarget = FRONT_TOOL_DEFAULT_MAPPING[key] ?? key;
    const target = rawTarget === null ? key : normalizeKey(rawTarget);
    if (target !== key && !methodByKey.has(target)) {
      throw new Error(`工具「${key}」选择的计费项「${target}」不存在`);
    }
    if (target === defaultTarget) continue;
    overrides[key] = target === key ? null : target;
  }
  const next = mergeFrontToolAliases(overrides);
  await db
    .insert(siteSettings)
    .values({
      key: FRONT_TOOL_ALIAS_SETTING_KEY,
      value: JSON.stringify(overrides),
      updateTime: new Date(),
    })
    .onConflictDoUpdate({
      target: siteSettings.key,
      set: { value: JSON.stringify(overrides), updateTime: new Date() },
    });
  aliasCache = { at: Date.now(), value: next };
  currentAliases = next;
  await recordAudit({
    adminId,
    action: "billing.front_tool_mapping.update",
    targetType: "site_setting",
    targetId: FRONT_TOOL_ALIAS_SETTING_KEY,
    before: { aliases: before, overrides: beforeOverrides },
    after: { aliases: next, overrides },
  });
  return { aliases: next, overrides };
}
