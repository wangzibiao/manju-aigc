import {
  clonePeakRules,
  COST_RESOLUTION_OPTIONS,
  defaultPeakRules,
  isPeakCostTime,
  normalizePeakRulesInput,
  normalizeResolution,
  parsePeakRulesInput,
  summarizePeakRules,
  type CostPeakRules,
} from "@/server/cost-pricing";

/**
 * 前台扣点动态倍率：存放在 billing_matrix.dynamic_rules JSONB。
 * - cache_hit_multiplier：缓存命中部分的扣点倍率（0 = 命中部分免费，1 = 不区分缓存）
 * - peak_multiplier + peak_*：峰时时段内整体扣点倍率（与上游成本规则同构，但独立配置）
 */
export type BillingDynamicRules = {
  cacheHitMultiplier: number;
  peakMultiplier: number;
  peakRules: CostPeakRules;
};

/** 解析度售价档位：键为 360P/480P/720P/1080P 等，值为该档位扣点（0 或缺省表示沿用基础扣点）。 */
export type BillingPriceTiers = Record<string, number>;

export type BillingUsageSummary = {
  inputTokens: number;
  outputTokens: number;
  cacheHitTokens: number;
  cacheMissTokens: number;
  calls: number;
};

export type BillingDynamicCalculation = {
  basePoints: number;
  points: number;
  cacheHitRatio: number;
  cacheFactor: number;
  isPeak: boolean;
  peakFactor: number;
  usage: BillingUsageSummary;
};

export function defaultBillingDynamicRules(): BillingDynamicRules {
  return {
    cacheHitMultiplier: 1,
    peakMultiplier: 1,
    peakRules: defaultPeakRules(),
  };
}

export function cloneBillingDynamicRules(rules: BillingDynamicRules): BillingDynamicRules {
  return {
    cacheHitMultiplier: rules.cacheHitMultiplier,
    peakMultiplier: rules.peakMultiplier,
    peakRules: clonePeakRules(rules.peakRules),
  };
}

export function billingDynamicRulesActive(rules: BillingDynamicRules): boolean {
  const peakActive =
    rules.peakMultiplier > 1 &&
    rules.peakRules.weekdays.length > 0 &&
    rules.peakRules.windows.length > 0;
  return rules.cacheHitMultiplier < 1 || peakActive;
}

function toRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function pick(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key];
  }
  return undefined;
}

function roundMultiplier(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/** 宽松解析落库规则，缺省或异常回退为固定扣点。 */
export function normalizeBillingDynamicRules(value: unknown): BillingDynamicRules {
  const record = toRecord(typeof value === "string" ? safeJson(value) : value);
  const nested = toRecord(pick(record, ["peakRules", "peak_rules"]));
  const cacheRaw = pick(record, ["cacheHitMultiplier", "cache_hit_multiplier"]);
  const peakRaw = pick(record, ["peakMultiplier", "peak_multiplier"]);
  const cacheParsed = Number(cacheRaw);
  const peakParsed = Number(peakRaw);
  const cacheHitMultiplier =
    cacheRaw !== undefined && Number.isFinite(cacheParsed)
      ? Math.min(1, Math.max(0, roundMultiplier(cacheParsed)))
      : 1;
  const peakMultiplier =
    peakRaw !== undefined && Number.isFinite(peakParsed)
      ? Math.min(10, Math.max(1, roundMultiplier(peakParsed)))
      : 1;
  const peakRules = normalizePeakRulesInput({
    timezone: pick(nested, ["timezone"]) ?? pick(record, ["peakTimezone", "peak_timezone"]),
    weekdays: pick(nested, ["weekdays"]) ?? pick(record, ["peakWeekdays", "peak_weekdays"]),
    windows: pick(nested, ["windows"]) ?? pick(record, ["peakWindows", "peak_windows"]),
    holidays: pick(nested, ["holidays"]) ?? pick(record, ["peakHolidays", "peak_holidays"]),
  });
  return { cacheHitMultiplier, peakMultiplier, peakRules };
}

function safeJson(text: string): unknown {
  try {
    const trimmed = text.trim();
    if (!trimmed) return {};
    return JSON.parse(trimmed);
  } catch {
    return {};
  }
}

/** 严格校验后台提交的动态规则。 */
export function parseBillingDynamicRulesInput(input: unknown): BillingDynamicRules {
  if (input === undefined || input === null || input === "") {
    return defaultBillingDynamicRules();
  }
  let source = input;
  if (typeof input === "string") {
    try {
      source = input.trim() ? JSON.parse(input) : {};
    } catch {
      throw new Error("动态倍率规则格式错误，需为 JSON 对象");
    }
  }
  const record = toRecord(source);
  if (source !== null && typeof source === "object" && Array.isArray(source)) {
    throw new Error("动态倍率规则格式错误，需为 JSON 对象");
  }
  const nested = pick(record, ["peakRules", "peak_rules"]);
  const nestedRecord = toRecord(nested);

  let cacheHitMultiplier = 1;
  const cacheRaw = pick(record, ["cacheHitMultiplier", "cache_hit_multiplier"]);
  if (cacheRaw !== undefined && String(cacheRaw).trim() !== "") {
    const parsed = Number(cacheRaw);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
      throw new Error("缓存命中倍率必须是 0 到 1 之间的数字（1 表示不区分缓存）");
    }
    cacheHitMultiplier = roundMultiplier(parsed);
  }

  let peakMultiplier = 1;
  const peakRaw = pick(record, ["peakMultiplier", "peak_multiplier"]);
  if (peakRaw !== undefined && String(peakRaw).trim() !== "") {
    const parsed = Number(peakRaw);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 10) {
      throw new Error("峰时倍率必须是 1 到 10 之间的数字（1 表示不启用峰谷）");
    }
    peakMultiplier = roundMultiplier(parsed);
  }

  const peakRules = parsePeakRulesInput({
    timezone: pick(nestedRecord, ["timezone"]) ?? pick(record, ["peakTimezone", "peak_timezone"]),
    weekdays: pick(nestedRecord, ["weekdays"]) ?? pick(record, ["peakWeekdays", "peak_weekdays"]),
    windows: pick(nestedRecord, ["windows"]) ?? pick(record, ["peakWindows", "peak_windows"]),
    holidays: pick(nestedRecord, ["holidays"]) ?? pick(record, ["peakHolidays", "peak_holidays"]),
  });

  if (peakMultiplier > 1) {
    if (!peakRules.weekdays.length) throw new Error("启用峰时倍率时，请至少选择一天");
    if (!peakRules.windows.length) throw new Error("启用峰时倍率时，请至少填写一个峰时时段");
  }

  return { cacheHitMultiplier, peakMultiplier, peakRules };
}

export function normalizeBillingPriceTiers(value: unknown): BillingPriceTiers {
  const source = typeof value === "string" ? safeJson(value) : value;
  const record = toRecord(source);
  const tiers: BillingPriceTiers = {};
  for (const [rawKey, rawValue] of Object.entries(record)) {
    const key = normalizeResolution(rawKey);
    const points = Math.max(0, Math.round(Number(rawValue) || 0));
    if (key && points > 0) tiers[key] = points;
  }
  return tiers;
}

/** 严格校验后台提交的售价档位：仅接受分辨率键与非负整数扣点。 */
export function parseBillingPriceTiersInput(input: unknown): BillingPriceTiers {
  if (input === undefined || input === null || input === "") return {};
  let source = input;
  if (typeof input === "string") {
    try {
      source = input.trim() ? JSON.parse(input) : {};
    } catch {
      throw new Error("售价档位格式错误，需为 JSON 对象");
    }
  }
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    throw new Error("售价档位格式错误，需为 JSON 对象");
  }
  const allowed = new Set<string>(COST_RESOLUTION_OPTIONS);
  const tiers: BillingPriceTiers = {};
  for (const [rawKey, rawValue] of Object.entries(source as Record<string, unknown>)) {
    const key = normalizeResolution(rawKey);
    if (!key || !allowed.has(key)) {
      throw new Error(`不支持的售价档位：${rawKey}（可选 ${[...allowed].join(" / ")}）`);
    }
    if (rawValue === "" || rawValue === null || rawValue === undefined) continue;
    const points = Number(rawValue);
    if (!Number.isFinite(points) || points < 0) {
      throw new Error(`${key} 售价扣点必须是不小于 0 的数字`);
    }
    const rounded = Math.round(points);
    if (rounded > 0) tiers[key] = rounded;
  }
  return tiers;
}

export function resolveBillingTierPoints(
  basePoints: number,
  tiers: BillingPriceTiers | null | undefined,
  resolution?: string | null,
): number {
  const base = Math.max(0, Math.round(Number(basePoints) || 0));
  const key = normalizeResolution(resolution);
  if (!key || !tiers) return base;
  const tier = Math.round(Number(tiers[key] || 0));
  return tier > 0 ? tier : base;
}

export function summarizeBillingPriceTiers(
  basePoints: number,
  tiers: BillingPriceTiers | null | undefined,
): string {
  const entries = Object.entries(tiers ?? {}).filter(([, points]) => points > 0);
  if (!entries.length) return "单一扣点";
  const order = new Map<string, number>(COST_RESOLUTION_OPTIONS.map((item, index) => [item, index]));
  entries.sort(([a], [b]) => (order.get(a) ?? 99) - (order.get(b) ?? 99));
  const base = Math.max(0, Math.round(Number(basePoints) || 0));
  return `基础 ${base} 点 · ${entries.map(([key, points]) => `${key} ${points} 点`).join(" / ")}`;
}

export function emptyBillingUsage(): BillingUsageSummary {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheHitTokens: 0,
    cacheMissTokens: 0,
    calls: 0,
  };
}

export function normalizeBillingUsage(value: BillingUsageSummary | null | undefined): BillingUsageSummary {
  if (!value) return emptyBillingUsage();
  const number = (raw: unknown) => {
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  };
  return {
    inputTokens: number(value.inputTokens),
    outputTokens: number(value.outputTokens),
    cacheHitTokens: number(value.cacheHitTokens),
    cacheMissTokens: number(value.cacheMissTokens),
    calls: Math.max(0, Math.floor(number(value.calls))),
  };
}

export function cacheHitRatioOf(usage: BillingUsageSummary): number {
  const hit = Math.max(0, usage.cacheHitTokens);
  const miss = Math.max(0, usage.cacheMissTokens);
  const total = Math.max(hit + miss, Math.max(0, usage.inputTokens));
  if (total <= 0) return 0;
  return Math.min(1, hit / total);
}

/**
 * 计算一次调用的动态扣点：
 * - 预扣（无 usage）：基础点 × 峰时倍率，向上取整，保证后续结算只退不补。
 * - 结算（有 usage）：基础点 × 峰时倍率 × [1 - 命中比例 × (1 - 缓存命中倍率)]，四舍五入。
 */
export function calculateBillingPoints(input: {
  basePoints: number;
  rules?: BillingDynamicRules | null;
  at?: Date | number | string;
  usage?: BillingUsageSummary | null;
  rounding?: "round" | "ceil";
}): BillingDynamicCalculation {
  const rules = input.rules ? normalizeBillingDynamicRules(input.rules) : defaultBillingDynamicRules();
  const basePoints = Math.max(0, Math.round(Number(input.basePoints) || 0));
  const usage = normalizeBillingUsage(input.usage);
  const peakActive =
    rules.peakMultiplier > 1 &&
    rules.peakRules.weekdays.length > 0 &&
    rules.peakRules.windows.length > 0;
  const isPeak = peakActive && isPeakCostTime(rules.peakRules, input.at);
  const peakFactor = isPeak ? rules.peakMultiplier : 1;
  const cacheHitRatio = cacheHitRatioOf(usage);
  const cacheFactor = 1 - cacheHitRatio * (1 - rules.cacheHitMultiplier);
  const raw = basePoints * peakFactor * cacheFactor;
  const rounded =
    input.rounding === "ceil" ? Math.ceil(raw - 1e-9) : Math.round(raw);
  return {
    basePoints,
    points: Math.max(0, rounded),
    cacheHitRatio,
    cacheFactor,
    isPeak,
    peakFactor,
    usage,
  };
}

export function prechargeBillingPoints(
  basePoints: number,
  rules?: BillingDynamicRules | null,
  at?: Date | number | string,
): BillingDynamicCalculation {
  return calculateBillingPoints({ basePoints, rules, at, rounding: "ceil" });
}

/** 结算金额不允许超过预扣金额（缓存命中只能退差，不补扣）。 */
export function settleBillingPoints(input: {
  basePoints: number;
  rules?: BillingDynamicRules | null;
  at?: Date | number | string;
  usage?: BillingUsageSummary | null;
  prechargedPoints: number;
}): BillingDynamicCalculation & { prechargedPoints: number } {
  const calculation = calculateBillingPoints({
    basePoints: input.basePoints,
    rules: input.rules,
    at: input.at,
    usage: input.usage,
    rounding: "round",
  });
  const prechargedPoints = Math.max(0, Math.round(Number(input.prechargedPoints) || 0));
  return {
    ...calculation,
    points: Math.min(prechargedPoints, calculation.points),
    prechargedPoints,
  };
}

export function summarizeBillingDynamicRules(rules: BillingDynamicRules): string {
  if (!billingDynamicRulesActive(rules)) return "固定扣点";
  const parts: string[] = [];
  if (rules.cacheHitMultiplier < 1) {
    parts.push(`缓存命中 ×${formatMultiplier(rules.cacheHitMultiplier)}`);
  }
  if (rules.peakMultiplier > 1 && rules.peakRules.windows.length > 0) {
    parts.push(`峰时 ×${formatMultiplier(rules.peakMultiplier)}（${summarizePeakRules(rules.peakRules)}）`);
  }
  return parts.join(" · ");
}

function formatMultiplier(value: number): string {
  return String(Number(value.toFixed(4)));
}

/** 扣点结算明细，写入流水备注，便于对账。 */
export function describeBillingSettlement(
  calculation: BillingDynamicCalculation,
  prechargedPoints?: number,
): string {
  const parts: string[] = [`基础 ${calculation.basePoints} 点`];
  if (calculation.isPeak) parts.push(`峰时 ×${formatMultiplier(calculation.peakFactor)}`);
  if (calculation.cacheHitRatio > 0) {
    const ratio = Math.round(calculation.cacheHitRatio * 1000) / 10;
    parts.push(`缓存命中 ${ratio}% ×${formatMultiplier(calculation.cacheFactor)}`);
  }
  if (prechargedPoints !== undefined && prechargedPoints !== calculation.points) {
    parts.push(`预扣 ${prechargedPoints} → 实扣 ${calculation.points}`);
  }
  return `动态扣点：${parts.join("，")}`;
}
