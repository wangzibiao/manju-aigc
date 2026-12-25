/**
 * 上游实际成本计价：价格统一存放在 api_configs.config.params 的 cost_* 字段，
 * 按渠道配置实时计算，不在代码里写死单价。
 */

export const COST_UNITS = [
  "per_call",
  "per_image",
  "per_second",
  "per_1k_tokens",
  "per_1m_tokens",
  "per_10k_chars",
  "per_minute",
] as const;

export type CostUnit = (typeof COST_UNITS)[number];

export type CostUnitOption = {
  value: CostUnit;
  label: string;
  hint: string;
  priceLabel: string;
  supportsResolutionTiers: boolean;
  usesTokenPrices: boolean;
  supportsCachePricing: boolean;
  supportsPeakPricing: boolean;
};

export const COST_UNIT_OPTIONS: CostUnitOption[] = [
  {
    value: "per_call",
    label: "按次计费",
    hint: "每次成功调用计一次固定成本，适合链接解析、固定单价接口。",
    priceLabel: "单次成本（元）",
    supportsResolutionTiers: false,
    usesTokenPrices: false,
    supportsCachePricing: false,
    supportsPeakPricing: false,
  },
  {
    value: "per_image",
    label: "按张计费",
    hint: "按成功生成的图片张数计价，适合图片生成接口。",
    priceLabel: "每张成本（元）",
    supportsResolutionTiers: false,
    usesTokenPrices: false,
    supportsCachePricing: false,
    supportsPeakPricing: false,
  },
  {
    value: "per_second",
    label: "按秒计费",
    hint: "按视频/音频时长计费，可按 360P / 480P / 540P / 720P / 1080P 分辨率分别设置每秒单价。",
    priceLabel: "每秒基础成本（元）",
    supportsResolutionTiers: true,
    usesTokenPrices: false,
    supportsCachePricing: false,
    supportsPeakPricing: false,
  },
  {
    value: "per_1k_tokens",
    label: "按千 Token 计费",
    hint: "文本/视觉模型按输入与输出 Token 分开计价（单位：元 / 千 Token）。",
    priceLabel: "",
    supportsResolutionTiers: false,
    usesTokenPrices: true,
    supportsCachePricing: false,
    supportsPeakPricing: false,
  },
  {
    value: "per_1m_tokens",
    label: "按百万 Token 计费",
    hint: "大模型按百万 Token 报价，支持缓存命中/未命中分开计价与峰谷时段倍率（如 DeepSeek）。",
    priceLabel: "",
    supportsResolutionTiers: false,
    usesTokenPrices: true,
    supportsCachePricing: true,
    supportsPeakPricing: true,
  },
  {
    value: "per_10k_chars",
    label: "按万字符计费",
    hint: "语音合成按输入文本字符数计价，适合按万字符报价的 TTS 模型。",
    priceLabel: "每万字符成本（元）",
    supportsResolutionTiers: false,
    usesTokenPrices: false,
    supportsCachePricing: false,
    supportsPeakPricing: false,
  },
  {
    value: "per_minute",
    label: "按分钟计费",
    hint: "按音频/视频分钟数计费，适合按分钟报价的转写接口。",
    priceLabel: "每分钟成本（元）",
    supportsResolutionTiers: false,
    usesTokenPrices: false,
    supportsCachePricing: false,
    supportsPeakPricing: false,
  },
];

export const COST_RESOLUTION_OPTIONS = ["360P", "480P", "540P", "720P", "1080P", "2K", "4K"] as const;

export type CostPeakWindow = {
  start: string;
  end: string;
};

export type CostPeakRules = {
  timezone: string;
  /** ISO 星期：1=周一 ... 7=周日 */
  weekdays: number[];
  windows: CostPeakWindow[];
  /** YYYY-MM-DD，节假日全天按标准价（闲时）计算 */
  holidays: string[];
};

export type CostPricing = {
  unit: CostUnit;
  /** 单位基础成本，单位：分（Token 单价除外）。 */
  priceCents: number;
  /** 分辨率档位每秒单价，单位：分/秒。 */
  resolutionPrices: Record<string, number>;
  /** 输入 Token 单价（缓存未命中/普通输入），按千或百万 Token 计。 */
  inputPriceCents: number;
  /** 输出 Token 单价，按千或百万 Token 计。 */
  outputPriceCents: number;
  /** 缓存命中输入单价（按百万 Token 计），0 表示未单独配置，沿用输入单价。 */
  cacheHitInputPriceCents: number;
  /** 峰时倍率，>= 1；1 或未配置峰时时段表示不启用峰谷。 */
  peakMultiplier: number;
  peakRules: CostPeakRules;
  configured: boolean;
};

export type CostUsage = {
  /** 通用计量数（如 image 张数、video 秒数）。 */
  units?: number;
  unitLabel?: string;
  images?: number;
  seconds?: number;
  minutes?: number;
  chars?: number;
  inputTokens?: number;
  outputTokens?: number;
  /** 命中缓存的输入 Token 数（如 DeepSeek prompt_cache_hit_tokens）。 */
  cacheHitTokens?: number;
  /** 未命中缓存的输入 Token 数（如 DeepSeek prompt_cache_miss_tokens）。 */
  cacheMissTokens?: number;
  resolution?: string;
  /** 调用时间，用于判断峰谷时段；不传时按当前时间计算。 */
  at?: Date | number | string;
};

export type CostPricingInput = {
  costUnit?: unknown;
  priceCents?: unknown;
  resolutionPrices?: unknown;
  inputPriceCents?: unknown;
  outputPriceCents?: unknown;
  cacheHitInputPriceCents?: unknown;
  peakMultiplier?: unknown;
  peakTimezone?: unknown;
  peakWeekdays?: unknown;
  peakWindows?: unknown;
  peakHolidays?: unknown;
};

export type CostEvaluation = {
  cents: number;
  isPeak: boolean;
  peakMultiplier: number;
  inputTokens: number;
  outputTokens: number;
  cacheHitTokens: number;
  cacheMissTokens: number;
};

const LEGACY_PRICE_KEYS = [
  "price_per_call_cents",
  "price_per_image_cents",
  "price_per_second_cents",
  "price_per_10k_chars_cents",
  "price_per_minute_cents",
] as const;

const COST_PARAM_KEYS = [
  ...LEGACY_PRICE_KEYS,
  "cost_unit",
  "cost_price_cents",
  "cost_resolution_prices",
  "input_price_per_1k_cents",
  "output_price_per_1k_cents",
  "cost_input_per_1k_cents",
  "cost_output_per_1k_cents",
  "input_price_per_1m_cents",
  "output_price_per_1m_cents",
  "cost_input_per_1m_cents",
  "cost_output_per_1m_cents",
  "cache_hit_input_price_per_1m_cents",
  "cost_peak_multiplier",
  "cost_peak_timezone",
  "cost_peak_weekdays",
  "cost_peak_windows",
  "cost_peak_holidays",
];

const DEFAULT_PEAK_WEEKDAYS = [1, 2, 3, 4, 5];
const DEFAULT_PEAK_TIMEZONE = "Asia/Shanghai";

export function defaultPeakRules(): CostPeakRules {
  return {
    timezone: DEFAULT_PEAK_TIMEZONE,
    weekdays: [...DEFAULT_PEAK_WEEKDAYS],
    windows: [],
    holidays: [],
  };
}

export function clonePeakRules(rules: CostPeakRules): CostPeakRules {
  return {
    timezone: rules.timezone,
    weekdays: [...rules.weekdays],
    windows: rules.windows.map((window) => ({ ...window })),
    holidays: [...rules.holidays],
  };
}

export function asParamsRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function toNonNegative(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function roundRate(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function isCostUnit(value: unknown): value is CostUnit {
  return typeof value === "string" && (COST_UNITS as readonly string[]).includes(value);
}

function isTokenUnit(unit: CostUnit): boolean {
  return unit === "per_1k_tokens" || unit === "per_1m_tokens";
}

export function normalizeResolution(value: unknown): string {
  const text = String(value ?? "").trim().toUpperCase();
  if (!text) return "";
  if (text === "2K" || text === "4K") return text;
  if (text.includes("360")) return "360P";
  if (text.includes("480")) return "480P";
  if (text.includes("540")) return "540P";
  if (text.includes("720")) return "720P";
  if (text.includes("1080")) return "1080P";
  const size = /^(\d+)\s*[X×*]\s*(\d+)$/.exec(text);
  if (size) {
    const longest = Math.max(Number(size[1]), Number(size[2]));
    if (longest >= 3600) return "4K";
    if (longest >= 2000) return "2K";
    if (longest >= 1080) return "1080P";
    if (longest >= 720) return "720P";
    if (longest >= 540) return "540P";
    if (longest >= 480) return "480P";
    if (longest >= 360) return "360P";
  }
  return text.slice(0, 16);
}

function normalizeResolutionPrices(value: unknown): Record<string, number> {
  const record: Record<string, number> = {};
  if (Array.isArray(value)) {
    for (const item of value) {
      const row = asParamsRecord(item);
      const key = normalizeResolution(row.resolution ?? row.label);
      const price = toNonNegative(row.priceCents ?? row.price_cents ?? row.price);
      if (key && price > 0) record[key] = roundRate(price);
    }
    return record;
  }
  const source = asParamsRecord(value);
  for (const [rawKey, rawPrice] of Object.entries(source)) {
    const key = normalizeResolution(rawKey);
    const price = toNonNegative(rawPrice);
    if (key && price > 0) record[key] = roundRate(price);
  }
  return record;
}

function resolutionPriceOf(
  prices: Record<string, number>,
  resolution: string | undefined,
): number | null {
  const key = normalizeResolution(resolution);
  if (key && prices[key] !== undefined) return prices[key];
  if (prices["720P"] !== undefined) return prices["720P"];
  const first = Object.values(prices)[0];
  return first === undefined ? null : first;
}

const WEEKDAY_ALIASES: Record<string, number> = {
  "1": 1,
  "一": 1,
  "周一": 1,
  mon: 1,
  monday: 1,
  "2": 2,
  "二": 2,
  "周二": 2,
  tue: 2,
  tuesday: 2,
  "3": 3,
  "三": 3,
  "周三": 3,
  wed: 3,
  wednesday: 3,
  "4": 4,
  "四": 4,
  "周四": 4,
  thu: 4,
  thursday: 4,
  "5": 5,
  "五": 5,
  "周五": 5,
  fri: 5,
  friday: 5,
  "6": 6,
  "六": 6,
  "周六": 6,
  sat: 6,
  saturday: 6,
  "7": 7,
  "日": 7,
  "天": 7,
  "周日": 7,
  "周天": 7,
  sun: 7,
  sunday: 7,
};

function toWeekdayNumber(item: unknown): number | null {
  const key = String(item ?? "").trim().toLowerCase();
  return WEEKDAY_ALIASES[key] ?? null;
}

function listTokens(value: unknown, splitPattern: RegExp): unknown[] {
  if (Array.isArray(value)) return value.flatMap((item) => listTokens(item, splitPattern));
  if (typeof value === "string") {
    return value
      .split(splitPattern)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (value === undefined || value === null || value === "") return [];
  return [value];
}

function parseWeekdaysValue(value: unknown, strict: boolean): number[] {
  if (value === undefined || value === null || (typeof value === "string" && !value.trim())) {
    return [...DEFAULT_PEAK_WEEKDAYS];
  }
  const raw = listTokens(value, /[,，\s]+/);
  const days = new Set<number>();
  for (const item of raw) {
    const day = toWeekdayNumber(item);
    if (!day) {
      if (strict) throw new Error("峰时星期配置错误，取值为 1-7（周一至周日）");
      continue;
    }
    days.add(day);
  }
  return [...days].sort((a, b) => a - b);
}

function parseClockMinutes(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return hour * 60 + minute;
}

function padClock(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function parsePeakWindowToken(token: unknown, strict: boolean): CostPeakWindow | null {
  let startText = "";
  let endText = "";
  if (typeof token === "string") {
    const pieces = token
      .trim()
      .split(/\s*(?:-|~|–|—|至|到)\s*/)
      .filter(Boolean);
    if (pieces.length !== 2) {
      if (strict) throw new Error("峰时时段格式错误，请使用 HH:MM-HH:MM（如 09:00-12:00）");
      return null;
    }
    [startText, endText] = pieces;
  } else {
    const row = asParamsRecord(token);
    startText = String(row.start ?? row.startTime ?? row.from ?? "").trim();
    endText = String(row.end ?? row.endTime ?? row.to ?? "").trim();
  }
  const start = parseClockMinutes(startText);
  const end = parseClockMinutes(endText);
  if (start === null || end === null) {
    if (strict) throw new Error("峰时时段格式错误，请使用 HH:MM-HH:MM（如 09:00-12:00）");
    return null;
  }
  if (start >= end) {
    if (strict) throw new Error("峰时时段的开始时间必须早于结束时间");
    return null;
  }
  return {
    start: padClock(Math.floor(start / 60), start % 60),
    end: padClock(Math.floor(end / 60), end % 60),
  };
}

function parsePeakWindowsValue(value: unknown, strict: boolean): CostPeakWindow[] {
  const tokens = listTokens(value, /[,，;；\n\r]+/);
  const map = new Map<string, CostPeakWindow>();
  for (const token of tokens) {
    const window = parsePeakWindowToken(token, strict);
    if (!window) continue;
    map.set(`${window.start}-${window.end}`, window);
  }
  return [...map.values()].sort((a, b) => a.start.localeCompare(b.start));
}

function isValidHolidayDate(text: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function parseHolidaysValue(value: unknown, strict: boolean): string[] {
  const tokens = listTokens(value, /[,，;；\s]+/);
  const dates = new Set<string>();
  for (const token of tokens) {
    const text = String(token ?? "").trim();
    if (!text) continue;
    if (!isValidHolidayDate(text)) {
      if (strict) throw new Error("节假日日期格式错误，请使用 YYYY-MM-DD（如 2026-10-01）");
      continue;
    }
    dates.add(text);
  }
  return [...dates].sort();
}

function isValidTimeZone(timezone: string): boolean {
  if (!timezone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format();
    return true;
  } catch {
    return false;
  }
}

function parseTimezoneValue(value: unknown, strict: boolean): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return DEFAULT_PEAK_TIMEZONE;
  if (!isValidTimeZone(text)) {
    if (strict) throw new Error("峰时时区无效，例如 Asia/Shanghai");
    return DEFAULT_PEAK_TIMEZONE;
  }
  return text;
}

function asHolidayList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter((item) => isValidHolidayDate(item))
      .sort();
  }
  return [];
}

function readPeakRules(record: Record<string, unknown>): CostPeakRules {
  return {
    timezone: parseTimezoneValue(record.cost_peak_timezone, false),
    weekdays: parseWeekdaysValue(record.cost_peak_weekdays, false),
    windows: parsePeakWindowsValue(record.cost_peak_windows, false),
    holidays: asHolidayList(record.cost_peak_holidays),
  };
}

export type PeakRulesInput = {
  timezone?: unknown;
  weekdays?: unknown;
  windows?: unknown;
  holidays?: unknown;
};

/** 严格校验后台提交的峰谷规则（时区/星期/时段/节假日）。 */
export function parsePeakRulesInput(input: PeakRulesInput): CostPeakRules {
  return {
    timezone: parseTimezoneValue(input.timezone, true),
    weekdays: parseWeekdaysValue(input.weekdays, true),
    windows: parsePeakWindowsValue(input.windows, true),
    holidays: parseHolidaysValue(input.holidays, true),
  };
}

/** 宽松读取已落库的峰谷规则，非法字段回退默认值。 */
export function normalizePeakRulesInput(input: PeakRulesInput): CostPeakRules {
  return {
    timezone: parseTimezoneValue(input.timezone, false),
    weekdays: parseWeekdaysValue(input.weekdays, false),
    windows: parsePeakWindowsValue(input.windows, false),
    holidays: parseHolidaysValue(input.holidays, false),
  };
}

/** 从接口配置 params 读取计价规则，兼容旧 price_per_* 字段。 */
export function readCostPricing(params: unknown): CostPricing {
  const record = asParamsRecord(params);
  const resolutionPrices = normalizeResolutionPrices(record.cost_resolution_prices);
  const input1k = toNonNegative(
    record.input_price_per_1k_cents ?? record.cost_input_per_1k_cents,
  );
  const output1k = toNonNegative(
    record.output_price_per_1k_cents ?? record.cost_output_per_1k_cents,
  );
  const input1m = toNonNegative(
    record.input_price_per_1m_cents ?? record.cost_input_per_1m_cents,
  );
  const output1m = toNonNegative(
    record.output_price_per_1m_cents ?? record.cost_output_per_1m_cents,
  );

  let unit: CostUnit | null = isCostUnit(record.cost_unit) ? record.cost_unit : null;
  if (!unit) {
    if (input1k > 0 || output1k > 0) unit = "per_1k_tokens";
    else if (input1m > 0 || output1m > 0) unit = "per_1m_tokens";
    else if (toNonNegative(record.price_per_call_cents) > 0) unit = "per_call";
    else if (toNonNegative(record.price_per_image_cents) > 0) unit = "per_image";
    else if (
      toNonNegative(record.price_per_second_cents) > 0 ||
      Object.keys(resolutionPrices).length > 0
    )
      unit = "per_second";
    else if (toNonNegative(record.price_per_10k_chars_cents) > 0) unit = "per_10k_chars";
    else if (toNonNegative(record.price_per_minute_cents) > 0) unit = "per_minute";
  }

  if (!unit) {
    return {
      unit: "per_call",
      priceCents: 0,
      resolutionPrices: {},
      inputPriceCents: 0,
      outputPriceCents: 0,
      cacheHitInputPriceCents: 0,
      peakMultiplier: 1,
      peakRules: defaultPeakRules(),
      configured: false,
    };
  }

  let priceCents = toNonNegative(record.cost_price_cents);
  if (priceCents <= 0) {
    switch (unit) {
      case "per_call":
        priceCents = toNonNegative(record.price_per_call_cents);
        break;
      case "per_image":
        priceCents = toNonNegative(record.price_per_image_cents);
        break;
      case "per_second":
        priceCents = toNonNegative(record.price_per_second_cents);
        break;
      case "per_10k_chars":
        priceCents = toNonNegative(record.price_per_10k_chars_cents);
        break;
      case "per_minute":
        priceCents = toNonNegative(record.price_per_minute_cents);
        break;
      case "per_1k_tokens":
      case "per_1m_tokens":
        priceCents = 0;
        break;
    }
  }

  const effectiveInput =
    unit === "per_1m_tokens" ? input1m : unit === "per_1k_tokens" ? input1k : 0;
  const effectiveOutput =
    unit === "per_1m_tokens" ? output1m : unit === "per_1k_tokens" ? output1k : 0;
  const cacheHitInputPriceCents =
    unit === "per_1m_tokens"
      ? toNonNegative(record.cache_hit_input_price_per_1m_cents)
      : 0;
  const rawPeakMultiplier = toNonNegative(record.cost_peak_multiplier);
  const peakMultiplier =
    isTokenUnit(unit) && rawPeakMultiplier > 1 ? roundRate(rawPeakMultiplier) : 1;
  const peakRules = readPeakRules(record);
  const configured =
    unit === "per_1k_tokens" || unit === "per_1m_tokens"
      ? effectiveInput > 0 || effectiveOutput > 0
      : unit === "per_second"
        ? priceCents > 0 || Object.keys(resolutionPrices).length > 0
        : priceCents > 0;

  return {
    unit,
    priceCents: roundRate(priceCents),
    resolutionPrices: unit === "per_second" ? resolutionPrices : {},
    inputPriceCents: roundRate(effectiveInput),
    outputPriceCents: roundRate(effectiveOutput),
    cacheHitInputPriceCents: roundRate(cacheHitInputPriceCents),
    peakMultiplier,
    peakRules,
    configured,
  };
}

function parseNumeric(value: unknown, label: string): number {
  if (value === undefined || value === null || value === "") return 0;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${label}必须是不小于 0 的数字`);
  }
  if (parsed > 100_000_000) throw new Error(`${label}数值过大`);
  return roundRate(parsed);
}

/** 校验后台提交的成本配置，返回可落库的标准计价对象。 */
export function parseCostPricingInput(input: CostPricingInput): CostPricing {
  const unitRaw = String(input.costUnit ?? "").trim();
  if (!isCostUnit(unitRaw)) throw new Error("请选择成本计价方式");
  const unit = unitRaw;
  const priceCents = parseNumeric(input.priceCents, "单位成本");
  const inputPriceCents = parseNumeric(input.inputPriceCents, "输入 Token 单价");
  const outputPriceCents = parseNumeric(input.outputPriceCents, "输出 Token 单价");
  const cacheHitInputPriceCents = parseNumeric(
    input.cacheHitInputPriceCents,
    "缓存命中输入单价",
  );

  const resolutionPrices: Record<string, number> = {};
  if (unit === "per_second") {
    const source = input.resolutionPrices;
    const entries = Array.isArray(source)
      ? source.map((item) => {
          const row = asParamsRecord(item);
          return [row.resolution ?? row.label, row.priceCents ?? row.price_cents ?? row.price];
        })
      : Object.entries(asParamsRecord(source));
    for (const [rawKey, rawPrice] of entries) {
      const key = normalizeResolution(rawKey);
      if (!key) continue;
      if (!/^[A-Z0-9]+$/.test(key)) throw new Error("分辨率档位格式错误");
      const price = parseNumeric(rawPrice, `${key} 每秒成本`);
      if (price > 0) resolutionPrices[key] = price;
    }
  }

  let peakMultiplier = 1;
  let peakRules = defaultPeakRules();
  if (unit === "per_1m_tokens") {
    if (inputPriceCents <= 0 && outputPriceCents <= 0) {
      throw new Error("按百万 Token 计费时，输入或输出单价至少填写一项");
    }
    const multiplierInput = input.peakMultiplier;
    if (
      multiplierInput !== undefined &&
      multiplierInput !== null &&
      String(multiplierInput).trim() !== ""
    ) {
      const parsed = Number(multiplierInput);
      if (!Number.isFinite(parsed) || parsed < 1) {
        throw new Error("峰时倍率必须是不小于 1 的数字");
      }
      if (parsed > 10) throw new Error("峰时倍率不能超过 10");
      peakMultiplier = roundRate(parsed);
    }
    peakRules = {
      timezone: parseTimezoneValue(input.peakTimezone, true),
      weekdays: parseWeekdaysValue(input.peakWeekdays, true),
      windows: parsePeakWindowsValue(input.peakWindows, true),
      holidays: parseHolidaysValue(input.peakHolidays, true),
    };
    if (peakMultiplier > 1) {
      if (!peakRules.weekdays.length) throw new Error("启用峰时倍率时，请至少选择一天");
      if (!peakRules.windows.length) throw new Error("启用峰时倍率时，请至少填写一个峰时时段");
    }
  } else if (unit === "per_1k_tokens") {
    if (inputPriceCents <= 0 && outputPriceCents <= 0) {
      throw new Error("按千 Token 计费时，输入或输出单价至少填写一项");
    }
  } else if (unit === "per_second") {
    if (priceCents <= 0 && Object.keys(resolutionPrices).length === 0) {
      throw new Error("按秒计费时，请填写基础单价或至少一个分辨率档位单价");
    }
  } else if (priceCents <= 0) {
    throw new Error("请填写大于 0 的单位成本");
  }

  const tokenUnit = isTokenUnit(unit);
  return {
    unit,
    priceCents,
    resolutionPrices,
    inputPriceCents: tokenUnit ? inputPriceCents : 0,
    outputPriceCents: tokenUnit ? outputPriceCents : 0,
    cacheHitInputPriceCents: unit === "per_1m_tokens" ? cacheHitInputPriceCents : 0,
    peakMultiplier,
    peakRules,
    configured: true,
  };
}

/** 把成本配置写回 params，保留原有的适配器参数（poll_path / voice 等）。 */
export function mergeCostPricingParams(
  existingParams: unknown,
  pricing: CostPricing,
): Record<string, unknown> {
  const next = { ...asParamsRecord(existingParams) };
  for (const key of COST_PARAM_KEYS) delete next[key];
  next.cost_unit = pricing.unit;
  if (pricing.unit === "per_1k_tokens") {
    next.input_price_per_1k_cents = pricing.inputPriceCents;
    next.output_price_per_1k_cents = pricing.outputPriceCents;
  } else if (pricing.unit === "per_1m_tokens") {
    next.input_price_per_1m_cents = pricing.inputPriceCents;
    next.output_price_per_1m_cents = pricing.outputPriceCents;
    if (pricing.cacheHitInputPriceCents > 0) {
      next.cache_hit_input_price_per_1m_cents = pricing.cacheHitInputPriceCents;
    }
    next.cost_peak_multiplier = pricing.peakMultiplier;
    next.cost_peak_timezone = pricing.peakRules.timezone;
    next.cost_peak_weekdays = pricing.peakRules.weekdays;
    if (pricing.peakRules.windows.length > 0) {
      next.cost_peak_windows = pricing.peakRules.windows;
    }
    if (pricing.peakRules.holidays.length > 0) {
      next.cost_peak_holidays = pricing.peakRules.holidays;
    }
  } else {
    next.cost_price_cents = pricing.priceCents;
    if (pricing.unit === "per_second" && Object.keys(pricing.resolutionPrices).length > 0) {
      next.cost_resolution_prices = pricing.resolutionPrices;
    }
  }
  return next;
}

const WEEKDAY_NAMES = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];
const WEEKDAY_SHORT: Record<string, number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};
const dateTimeFormatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timezone: string): Intl.DateTimeFormat {
  const cached = dateTimeFormatters.get(timezone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: isValidTimeZone(timezone) ? timezone : DEFAULT_PEAK_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  dateTimeFormatters.set(timezone, formatter);
  return formatter;
}

function validDate(at: Date | number | string | undefined): Date {
  if (at instanceof Date && !Number.isNaN(at.getTime())) return at;
  if (at !== undefined) {
    const parsed = new Date(at);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

/** 按配置时区判断调用时间是否处于峰时时段。 */
export function isPeakCostTime(rules: CostPeakRules, at?: Date | number | string): boolean {
  if (!rules.weekdays.length || !rules.windows.length) return false;
  const parts = formatterFor(rules.timezone).formatToParts(validDate(at));
  const values = new Map(parts.map((part) => [part.type, part.value]));
  const weekday = WEEKDAY_SHORT[values.get("weekday") ?? ""] ?? 0;
  if (!rules.weekdays.includes(weekday)) return false;
  const dateKey = `${values.get("year")}-${values.get("month")}-${values.get("day")}`;
  if (rules.holidays.includes(dateKey)) return false;
  const hour = Number(values.get("hour") ?? 0) % 24;
  const minute = Number(values.get("minute") ?? 0);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return false;
  const clock = hour * 60 + minute;
  return rules.windows.some((window) => {
    const start = parseClockMinutes(window.start);
    const end = parseClockMinutes(window.end);
    if (start === null || end === null) return false;
    return clock >= start && clock < end;
  });
}

function tokenCostEvaluation(
  pricing: CostPricing,
  usage: CostUsage,
  divisor: number,
): CostEvaluation {
  const rawOutput = Math.max(0, usage.outputTokens ?? 0);
  const rawHit = Math.max(0, usage.cacheHitTokens ?? 0);
  const rawMiss = Math.max(0, usage.cacheMissTokens ?? 0);
  let rawInput = Math.max(0, usage.inputTokens ?? 0);
  if (rawInput === 0 && (rawHit > 0 || rawMiss > 0)) rawInput = rawHit + rawMiss;
  const hitTokens = Math.min(rawHit, rawInput);
  const missTokens = Math.max(0, rawInput - hitTokens);

  let cents = 0;
  if (rawInput === 0 && rawOutput === 0) {
    const tokens =
      usage.unitLabel === "token" && usage.units ? Math.max(0, usage.units) : 0;
    const fallbackPrice = pricing.inputPriceCents || pricing.outputPriceCents || 0;
    cents = (tokens * fallbackPrice) / divisor;
  } else {
    const hitPrice =
      pricing.cacheHitInputPriceCents > 0
        ? pricing.cacheHitInputPriceCents
        : pricing.inputPriceCents;
    cents =
      (hitTokens * hitPrice + missTokens * pricing.inputPriceCents + rawOutput * pricing.outputPriceCents) /
      divisor;
  }

  const isPeak =
    pricing.peakMultiplier > 1 && isPeakCostTime(pricing.peakRules, usage.at);
  if (isPeak) cents *= pricing.peakMultiplier;
  return {
    cents,
    isPeak,
    peakMultiplier: isPeak || pricing.peakMultiplier > 1 ? pricing.peakMultiplier : 1,
    inputTokens: rawInput,
    outputTokens: rawOutput,
    cacheHitTokens: hitTokens,
    cacheMissTokens: missTokens,
  };
}

/** 计算本次调用的上游成本明细（含缓存命中/未命中拆分与峰谷判定）。 */
export function evaluateCost(pricing: CostPricing, usage: CostUsage): CostEvaluation {
  const empty: CostEvaluation = {
    cents: 0,
    isPeak: false,
    peakMultiplier: 1,
    inputTokens: Math.max(0, usage.inputTokens ?? 0),
    outputTokens: Math.max(0, usage.outputTokens ?? 0),
    cacheHitTokens: 0,
    cacheMissTokens: 0,
  };
  if (!pricing.configured) return empty;

  switch (pricing.unit) {
    case "per_call":
      return { ...empty, cents: pricing.priceCents };
    case "per_image": {
      const images =
        usage.images ??
        (usage.unitLabel === "image" ? usage.units : undefined) ??
        usage.units ??
        1;
      return { ...empty, cents: pricing.priceCents * Math.max(0, images) };
    }
    case "per_second": {
      const tier = resolutionPriceOf(pricing.resolutionPrices, usage.resolution);
      const unitPrice = tier ?? pricing.priceCents;
      const seconds =
        usage.seconds ?? (usage.unitLabel === "second" ? usage.units : undefined) ?? 0;
      return { ...empty, cents: unitPrice * Math.max(0, seconds) };
    }
    case "per_minute": {
      const minutes = usage.minutes ?? (usage.seconds ?? 0) / 60;
      return { ...empty, cents: pricing.priceCents * Math.max(0, minutes) };
    }
    case "per_10k_chars": {
      const chars =
        usage.chars ?? (usage.unitLabel === "char" ? usage.units : undefined) ?? 0;
      return { ...empty, cents: (pricing.priceCents * Math.max(0, chars)) / 10_000 };
    }
    case "per_1k_tokens":
      return tokenCostEvaluation(pricing, usage, 1_000);
    case "per_1m_tokens":
      return tokenCostEvaluation(pricing, usage, 1_000_000);
  }
}

/** 计算本次调用的上游成本（单位：分，可含小数）。未配置成本时返回 0。 */
export function computeCostCents(pricing: CostPricing, usage: CostUsage): number {
  if (!pricing.configured) return 0;
  return evaluateCost(pricing, usage).cents;
}

/** 读取配置并计算上游成本（单位：元）。 */
export function computeCostYuan(params: unknown, usage: CostUsage): number {
  const cents = computeCostCents(readCostPricing(params), usage);
  return Math.max(0, cents) / 100;
}

export function formatCostCents(cents: number): string {
  if (!Number.isFinite(cents) || cents <= 0) return "未配置";
  const yuan = cents / 100;
  if (yuan >= 0.01) return `¥${yuan.toFixed(2)}`;
  return `¥${yuan.toFixed(4)}`;
}

function summarizeWeekdays(weekdays: number[]): string {
  const days = [...weekdays].sort((a, b) => a - b);
  if (days.length === 7) return "每天";
  if (days.join(",") === "1,2,3,4,5") return "周一至周五";
  return days
    .map((day) => WEEKDAY_NAMES[day] ?? "")
    .filter(Boolean)
    .join("、");
}

export function summarizePeakRules(rules: CostPeakRules): string {
  const windows = rules.windows.map((window) => `${window.start}-${window.end}`).join("、");
  const timezone = rules.timezone && rules.timezone !== DEFAULT_PEAK_TIMEZONE ? `，${rules.timezone}` : "";
  return `${summarizeWeekdays(rules.weekdays)} ${windows}${timezone}`.trim();
}

export function summarizeCostPricing(pricing: CostPricing): string {
  if (!pricing.configured) return "未配置成本";
  const unit = COST_UNIT_OPTIONS.find((item) => item.value === pricing.unit);
  switch (pricing.unit) {
    case "per_call":
      return `按次 ${formatCostCents(pricing.priceCents)}/次`;
    case "per_image":
      return `按张 ${formatCostCents(pricing.priceCents)}/张`;
    case "per_second": {
      const tiers = COST_RESOLUTION_OPTIONS.map((resolution) =>
        pricing.resolutionPrices[resolution] !== undefined
          ? `${resolution} ${formatCostCents(pricing.resolutionPrices[resolution])}/秒`
          : "",
      ).filter(Boolean);
      if (tiers.length > 0) return `按秒 ${tiers.join(" · ")}`;
      return `按秒 ${formatCostCents(pricing.priceCents)}/秒`;
    }
    case "per_10k_chars":
      return `按万字符 ${formatCostCents(pricing.priceCents)}/万字符`;
    case "per_minute":
      return `按分钟 ${formatCostCents(pricing.priceCents)}/分钟`;
    case "per_1k_tokens": {
      const parts: string[] = [];
      if (pricing.inputPriceCents > 0) {
        parts.push(`输入 ${formatCostCents(pricing.inputPriceCents)}/千Token`);
      }
      if (pricing.outputPriceCents > 0) {
        parts.push(`输出 ${formatCostCents(pricing.outputPriceCents)}/千Token`);
      }
      return `${unit?.label ?? "按千 Token 计费"} ${parts.join(" · ")}`;
    }
    case "per_1m_tokens": {
      const parts: string[] = [];
      if (pricing.cacheHitInputPriceCents > 0) {
        parts.push(`缓存命中 ${formatCostCents(pricing.cacheHitInputPriceCents)}/百万Token`);
        if (pricing.inputPriceCents > 0) {
          parts.push(`未命中 ${formatCostCents(pricing.inputPriceCents)}/百万Token`);
        }
      } else if (pricing.inputPriceCents > 0) {
        parts.push(`输入 ${formatCostCents(pricing.inputPriceCents)}/百万Token`);
      }
      if (pricing.outputPriceCents > 0) {
        parts.push(`输出 ${formatCostCents(pricing.outputPriceCents)}/百万Token`);
      }
      const peakActive =
        pricing.peakMultiplier > 1 &&
        pricing.peakRules.windows.length > 0 &&
        pricing.peakRules.weekdays.length > 0;
      const peak = peakActive
        ? ` · 峰时 ×${pricing.peakMultiplier}（${summarizePeakRules(pricing.peakRules)}）`
        : "";
      return `按百万Token ${parts.join(" · ")}${peak}`;
    }
  }
}

/** 从已有 params 推导默认计价方式，便于后台表单回显。 */
export function costPricingInputOf(pricing: CostPricing): {
  costUnit: CostUnit;
  priceCents: number;
  resolutionPrices: Record<string, number>;
  inputPriceCents: number;
  outputPriceCents: number;
  cacheHitInputPriceCents: number;
  peakMultiplier: number;
  peakRules: CostPeakRules;
} {
  return {
    costUnit: pricing.unit,
    priceCents: pricing.priceCents,
    resolutionPrices: { ...pricing.resolutionPrices },
    inputPriceCents: pricing.inputPriceCents,
    outputPriceCents: pricing.outputPriceCents,
    cacheHitInputPriceCents: pricing.cacheHitInputPriceCents,
    peakMultiplier: pricing.peakMultiplier,
    peakRules: clonePeakRules(pricing.peakRules),
  };
}
