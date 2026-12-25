/**
 * 接口方法统一扣点（售价）引擎：
 * - 计费方式与成本计价共用 7 种单位
 * - price_tiers：按分辨率覆盖单位扣点（按秒时为每秒扣点，其余为单次/单张扣点）
 * - price_rules：Token 类方法可分别设置输入/输出单价（千/百万 Token 点数）
 * - dynamic_rules：缓存命中倍率 + 峰谷倍率，预扣向上取整，结算四舍五入且不超过预扣
 */

import {
  apiMethodBillingOption,
  apiMethodBillingUnitFor,
  isApiMethodBillingMode,
  type ApiMethodBillingMode,
} from "@/lib/api-method-catalog";
import { isPeakCostTime, normalizeResolution, type CostUsage } from "@/server/cost-pricing";
import {
  billingDynamicRulesActive,
  cacheHitRatioOf,
  cloneBillingDynamicRules,
  defaultBillingDynamicRules,
  normalizeBillingDynamicRules,
  normalizeBillingPriceTiers,
  resolveBillingTierPoints,
  summarizeBillingDynamicRules,
  summarizeBillingPriceTiers,
  type BillingDynamicRules,
  type BillingPriceTiers,
} from "@/server/billing-dynamic";

export type MethodPriceRules = {
  /** 输入 Token 单价（点数 / 千或百万 Token）。 */
  inputPoint: number;
  /** 输出 Token 单价（点数 / 千或百万 Token）。 */
  outputPoint: number;
};

export type MethodPricing = {
  key: string;
  mode: ApiMethodBillingMode;
  unit: string;
  /** 单位基础扣点；Token 模式且配置 price_rules 时作为预扣兜底。 */
  point: number;
  /** 分辨率档位扣点。 */
  priceTiers: BillingPriceTiers;
  /** Token 输入/输出分离单价。 */
  priceRules: MethodPriceRules;
  dynamicRules: BillingDynamicRules;
};

export type MethodPricingRow = {
  key: string;
  billingMode: string;
  point: number;
  unit: string;
  priceTiers?: unknown;
  priceRules?: unknown;
  dynamicRules?: unknown;
};

export type MethodCalculation = {
  basePoints: number;
  basePointsRaw: number;
  points: number;
  cacheHitRatio: number;
  cacheFactor: number;
  isPeak: boolean;
  peakFactor: number;
  quantity: number | null;
};

function toRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function parseJsonObject(value: unknown, label: string): Record<string, unknown> {
  if (value === undefined || value === null || value === "") return {};
  let source = value;
  if (typeof value === "string") {
    try {
      source = value.trim() ? JSON.parse(value) : {};
    } catch {
      throw new Error(`${label}格式错误，需为 JSON 对象`);
    }
  }
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    throw new Error(`${label}格式错误，需为 JSON 对象`);
  }
  return source as Record<string, unknown>;
}

function pickNumber(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key];
  }
  return undefined;
}

function normalizePointRate(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.round(parsed * 100) / 100;
}

/** 宽松读取已落库的 Token 扣点规则。 */
export function normalizeMethodPriceRules(value: unknown): MethodPriceRules {
  const record = toRecord(typeof value === "string" ? safeJson(value) : value);
  return {
    inputPoint: normalizePointRate(
      pickNumber(record, ["inputPoint", "input_point", "input", "inputPrice"]),
    ),
    outputPoint: normalizePointRate(
      pickNumber(record, ["outputPoint", "output_point", "output", "outputPrice"]),
    ),
  };
}

/** 严格校验后台提交的 Token 扣点规则。 */
export function parseMethodPriceRulesInput(input: unknown): MethodPriceRules {
  const record = parseJsonObject(input, "Token 扣点规则");
  const read = (keys: string[], label: string): number => {
    const raw = pickNumber(record, keys);
    if (raw === undefined || raw === "") return 0;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0) {
      throw new Error(`${label}必须是不小于 0 的数字`);
    }
    if (parsed > 1_000_000) throw new Error(`${label}数值过大`);
    return Math.round(parsed * 100) / 100;
  };
  return {
    inputPoint: read(["inputPoint", "input_point", "input"], "输入 Token 扣点"),
    outputPoint: read(["outputPoint", "output_point", "output"], "输出 Token 扣点"),
  };
}

export function methodPriceRulesActive(rules: MethodPriceRules): boolean {
  return rules.inputPoint > 0 || rules.outputPoint > 0;
}

function safeJson(text: string): unknown {
  try {
    const trimmed = text.trim();
    return trimmed ? JSON.parse(trimmed) : {};
  } catch {
    return {};
  }
}

export function normalizeMethodBillingMode(value: unknown): ApiMethodBillingMode {
  return isApiMethodBillingMode(value) ? value : "per_call";
}

export function methodPricingFromRow(row: MethodPricingRow): MethodPricing {
  const mode = normalizeMethodBillingMode(row.billingMode);
  return {
    key: row.key.trim().toLowerCase(),
    mode,
    unit: row.unit.trim() || apiMethodBillingUnitFor(mode),
    point: Math.max(0, Math.round(Number(row.point) || 0)),
    priceTiers: normalizeBillingPriceTiers(row.priceTiers),
    priceRules: normalizeMethodPriceRules(row.priceRules),
    dynamicRules: normalizeBillingDynamicRules(row.dynamicRules),
  };
}

function isTokenMode(mode: ApiMethodBillingMode): boolean {
  return mode === "per_1k_tokens" || mode === "per_1m_tokens";
}

function tokenDivisor(mode: ApiMethodBillingMode): number {
  return mode === "per_1m_tokens" ? 1_000_000 : 1_000;
}

function positiveOrNull(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** 从用量里取当前计费单位的数量；无法得知时返回 null（预扣按 1 个单位兜底）。 */
export function methodQuantityOf(pricing: MethodPricing, usage?: CostUsage | null): number | null {
  const u = usage ?? {};
  const label = (u.unitLabel ?? "").trim().toLowerCase();
  switch (pricing.mode) {
    case "per_call":
      return 1;
    case "per_image":
      return (
        positiveOrNull(u.images) ??
        (label === "image" || label === "张" ? positiveOrNull(u.units) : null) ??
        positiveOrNull(u.units) ??
        null
      );
    case "per_second":
      return (
        positiveOrNull(u.seconds) ??
        (label === "second" || label === "秒" ? positiveOrNull(u.units) : null) ??
        positiveOrNull(u.units) ??
        null
      );
    case "per_minute": {
      const minutes = positiveOrNull(u.minutes);
      if (minutes !== null) return minutes;
      const seconds = positiveOrNull(u.seconds);
      if (seconds !== null) return seconds / 60;
      if (label === "minute" || label === "分钟") return positiveOrNull(u.units);
      return null;
    }
    case "per_10k_chars":
      return (
        positiveOrNull(u.chars) ??
        (label === "char" || label === "字符" ? positiveOrNull(u.units) : null) ??
        null
      );
    case "per_1k_tokens":
    case "per_1m_tokens": {
      const input = Math.max(0, Number(u.inputTokens) || 0);
      const output = Math.max(0, Number(u.outputTokens) || 0);
      const hit = Math.max(0, Number(u.cacheHitTokens) || 0);
      const miss = Math.max(0, Number(u.cacheMissTokens) || 0);
      const tokens = input + output > 0 ? input + output : hit + miss;
      if (tokens > 0) return tokens;
      if (label === "token") return positiveOrNull(u.units);
      return null;
    }
  }
}

function unitPointFor(pricing: MethodPricing, resolution?: string): number {
  const base = Math.max(0, Math.round(Number(pricing.point) || 0));
  if (!resolution) return base;
  return resolveBillingTierPoints(base, pricing.priceTiers, resolution);
}

/** 计算本次调用的基础点数（未叠加峰谷与缓存倍率），保留小数以便精确结算。 */
export function methodBasePoints(
  pricing: MethodPricing,
  usage?: CostUsage | null,
): { basePointsRaw: number; quantity: number | null } {
  const mode = pricing.mode;
  const quantity = methodQuantityOf(pricing, usage);
  const unitPoint = unitPointFor(pricing, usage?.resolution);
  if (isTokenMode(mode)) {
    const rules = pricing.priceRules;
    if (methodPriceRulesActive(rules)) {
      if (quantity === null) {
        return { basePointsRaw: Math.max(0, pricing.point), quantity };
      }
      const input = Math.max(0, Number(usage?.inputTokens) || 0);
      const output = Math.max(0, Number(usage?.outputTokens) || 0);
      const hit = Math.max(0, Number(usage?.cacheHitTokens) || 0);
      const miss = Math.max(0, Number(usage?.cacheMissTokens) || 0);
      const total = input + output > 0 ? input + output : hit + miss;
      const effectiveInput = input > 0 ? input : hit + miss;
      const divisor = tokenDivisor(mode);
      const raw =
        total > 0
          ? (effectiveInput * rules.inputPoint + output * rules.outputPoint) / divisor
          : (quantity * rules.inputPoint) / divisor;
      return { basePointsRaw: Math.max(0, raw), quantity };
    }
    if (quantity === null) {
      return { basePointsRaw: Math.max(0, pricing.point), quantity };
    }
    return {
      basePointsRaw: (Math.max(0, pricing.point) * quantity) / tokenDivisor(mode),
      quantity,
    };
  }

  const effectiveQuantity = quantity ?? 1;
  switch (mode) {
    case "per_call":
      return { basePointsRaw: unitPoint, quantity: 1 };
    case "per_image":
      return { basePointsRaw: unitPoint * effectiveQuantity, quantity };
    case "per_second":
      return { basePointsRaw: unitPoint * effectiveQuantity, quantity };
    case "per_minute":
      return { basePointsRaw: unitPoint * effectiveQuantity, quantity };
    case "per_10k_chars":
      return { basePointsRaw: (unitPoint * effectiveQuantity) / 10_000, quantity };
    default:
      return { basePointsRaw: unitPoint, quantity: 1 };
  }
}

function roundSettled(raw: number, pricing: MethodPricing): number {
  if (raw <= 0) return 0;
  const rounded = Math.round(raw);
  if (rounded === 0 && isTokenMode(pricing.mode)) return 1;
  return rounded;
}

function applyDynamic(input: {
  pricing: MethodPricing;
  basePointsRaw: number;
  quantity: number | null;
  usage?: CostUsage | null;
  at?: Date | number | string;
  rounding: "round" | "ceil";
}): MethodCalculation {
  const rules = input.pricing.dynamicRules;
  const usage = input.usage ?? {};
  const inputTokens = Math.max(0, Number(usage.inputTokens) || 0);
  const cacheHitTokens = Math.max(0, Number(usage.cacheHitTokens) || 0);
  const cacheMissTokens = Math.max(0, Number(usage.cacheMissTokens) || 0);
  const calls = Math.max(0, Math.floor(Number(usage.units) || (input.quantity ?? 1)));
  const summary = {
    inputTokens,
    outputTokens: Math.max(0, Number(usage.outputTokens) || 0),
    cacheHitTokens,
    cacheMissTokens,
    calls,
  };
  const peakActive =
    rules.peakMultiplier > 1 &&
    rules.peakRules.weekdays.length > 0 &&
    rules.peakRules.windows.length > 0;
  const isPeak = peakActive && isPeakCostTime(rules.peakRules, input.at);
  const peakFactor = isPeak ? rules.peakMultiplier : 1;
  const cacheHitRatio = cacheHitRatioOf(summary);
  const cacheFactor = 1 - cacheHitRatio * (1 - rules.cacheHitMultiplier);
  const raw = Math.max(0, input.basePointsRaw) * peakFactor * cacheFactor;
  const points =
    input.rounding === "ceil"
      ? Math.ceil(raw - 1e-9)
      : roundSettled(raw, input.pricing);
  return {
    basePoints: Math.round(input.basePointsRaw * 100) / 100,
    basePointsRaw: input.basePointsRaw,
    points: Math.max(0, points),
    cacheHitRatio,
    cacheFactor,
    isPeak,
    peakFactor,
    quantity: input.quantity,
  };
}

/** 直接按用量计算应扣点数（四舍五入，不预扣），用于后置结算与估算。 */
export function calculateMethodPoints(
  pricing: MethodPricing,
  usage?: CostUsage | null,
  at?: Date | number | string,
): MethodCalculation {
  const { basePointsRaw, quantity } = methodBasePoints(pricing, usage);
  return applyDynamic({ pricing, basePointsRaw, quantity, usage, at, rounding: "round" });
}

/** 预扣：基础点 × 峰时倍率，向上取整。 */
export function prechargeMethodPoints(
  pricing: MethodPricing,
  usage?: CostUsage | null,
  at?: Date | number | string,
): MethodCalculation {
  const { basePointsRaw, quantity } = methodBasePoints(pricing, usage);
  return applyDynamic({ pricing, basePointsRaw, quantity, usage, at, rounding: "ceil" });
}

/** 结算：按实际用量计算，四舍五入且不超过预扣（只退不补）。 */
export function settleMethodPoints(input: {
  pricing: MethodPricing;
  usage?: CostUsage | null;
  at?: Date | number | string;
  prechargedPoints: number;
}): MethodCalculation & { prechargedPoints: number } {
  const { basePointsRaw, quantity } = methodBasePoints(input.pricing, input.usage);
  const calculation = applyDynamic({
    pricing: input.pricing,
    basePointsRaw,
    quantity,
    usage: input.usage,
    at: input.at,
    rounding: "round",
  });
  const prechargedPoints = Math.max(0, Math.round(Number(input.prechargedPoints) || 0));
  return {
    ...calculation,
    points: Math.min(prechargedPoints, calculation.points),
    prechargedPoints,
  };
}

export function methodUnitLabel(pricing: Pick<MethodPricing, "mode" | "unit">): string {
  return pricing.unit || apiMethodBillingUnitFor(pricing.mode);
}

/** 后台/前台展示用售价摘要。 */
export function summarizeMethodPricing(pricing: MethodPricing): string {
  const option = apiMethodBillingOption(pricing.mode);
  const unit = methodUnitLabel(pricing);
  let base = "";
  switch (pricing.mode) {
    case "per_call":
      base = `${option.label} · 每${unit} ${pricing.point} 点`;
      break;
    case "per_image":
      base = `${option.label} · 每张 ${pricing.point} 点`;
      break;
    case "per_second": {
      const tierText = Object.keys(pricing.priceTiers).length
        ? `（${summarizeBillingPriceTiers(pricing.point, pricing.priceTiers)}）`
        : "";
      base = `${option.label} · 每秒 ${pricing.point} 点${tierText}`;
      break;
    }
    case "per_minute":
      base = `${option.label} · 每分钟 ${pricing.point} 点`;
      break;
    case "per_10k_chars":
      base = `${option.label} · 每万字符 ${pricing.point} 点`;
      break;
    case "per_1k_tokens":
    case "per_1m_tokens": {
      const label = pricing.mode === "per_1m_tokens" ? "百万Token" : "千Token";
      base = methodPriceRulesActive(pricing.priceRules)
        ? `${option.label} · 输入 ${pricing.priceRules.inputPoint} 点 / ${label} · 输出 ${pricing.priceRules.outputPoint} 点 / ${label}`
        : `${option.label} · 每${label} ${pricing.point} 点`;
      break;
    }
  }
  return billingDynamicRulesActive(pricing.dynamicRules)
    ? `${base} · ${summarizeBillingDynamicRules(pricing.dynamicRules)}`
    : base;
}

function formatPoint(value: number): string {
  return String(Number(value.toFixed(2)));
}

/** 扣点结算明细，写入流水备注便于对账。 */
export function describeMethodSettlement(
  calculation: MethodCalculation,
  prechargedPoints?: number,
): string {
  const parts: string[] = [`基础 ${formatPoint(calculation.basePoints)} 点`];
  if (calculation.isPeak) parts.push(`峰时 ×${formatPoint(calculation.peakFactor)}`);
  if (calculation.cacheHitRatio > 0) {
    const ratio = Math.round(calculation.cacheHitRatio * 1000) / 10;
    parts.push(`缓存命中 ${ratio}% ×${formatPoint(calculation.cacheFactor)}`);
  }
  if (prechargedPoints !== undefined && prechargedPoints !== calculation.points) {
    parts.push(`预扣 ${prechargedPoints} → 实扣 ${calculation.points}`);
  }
  return `动态扣点：${parts.join("，")}`;
}

/** 把旧的矩阵动态规则转成方法动态规则，便于平滑迁移。 */
export function cloneMethodPricing(pricing: MethodPricing): MethodPricing {
  return {
    ...pricing,
    priceTiers: { ...pricing.priceTiers },
    priceRules: { ...pricing.priceRules },
    dynamicRules: cloneBillingDynamicRules(pricing.dynamicRules),
  };
}

/** 读取方法配置的默认动态规则（未配置时为关闭）。 */
export function methodDynamicRulesOrDefault(value: unknown): BillingDynamicRules {
  return normalizeBillingDynamicRules(value ?? defaultBillingDynamicRules());
}

/** 仅用于兼容旧提交流程的签名占位：将分辨率归一化。 */
export function methodResolution(value: unknown): string {
  return normalizeResolution(value);
}
