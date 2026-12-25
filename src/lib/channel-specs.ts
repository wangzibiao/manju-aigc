import { ecommercePlatformGroups } from "@/lib/ecommerce-visual";

export const CHANNEL_SPEC_SETTING_KEY = "channels.specs";
export const CHANNEL_ASPECT_TOLERANCE = 0.02;

export type ChannelMediaKind = "image" | "video";
export type ChannelScope = "main" | "detail" | "video";

export type ChannelSpec = {
  id: string;
  label: string;
  kind: ChannelMediaKind;
  platform: string;
  scope: ChannelScope;
  aspect_ratios: string[];
  min_width: number;
  min_height: number;
  max_width: number;
  max_height: number;
  duration_min_sec: number;
  duration_max_sec: number;
  max_size_mb: number;
  naming: string;
  note: string;
  enabled: boolean;
};

export type ChannelSpecOverride = Partial<
  Pick<
    ChannelSpec,
    | "enabled"
    | "aspect_ratios"
    | "min_width"
    | "min_height"
    | "max_width"
    | "max_height"
    | "duration_min_sec"
    | "duration_max_sec"
    | "max_size_mb"
    | "naming"
    | "note"
  >
>;

export type ChannelSpecOverrideMap = Record<string, ChannelSpecOverride>;

export type ChannelSpecCheck = {
  key: string;
  label: string;
  passed: boolean;
  detail: string;
};

export type ChannelMediaMetrics = {
  kind: ChannelMediaKind;
  width: number;
  height: number;
  duration_sec?: number;
  size_bytes?: number;
};

export type ChannelValidation = {
  channel: string;
  label: string;
  checks: ChannelSpecCheck[];
  passed: boolean;
};

export class ChannelSpecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChannelSpecError";
  }
}

function clampInt(value: unknown, fallback: number, max = 100_000): number {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return fallback;
  return Math.min(max, Math.round(number));
}

function clampSeconds(value: unknown, fallback: number): number {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return fallback;
  return Math.min(3600, Math.round(number * 10) / 10);
}

function textOf(value: unknown, fallback: string, max: number): string {
  if (typeof value !== "string") return fallback;
  const text = value.replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : fallback;
}

export function isAspectRatio(value: string): boolean {
  const match = /^(\d+):(\d+)$/.exec(value.trim());
  if (!match) return false;
  return Number(match[1]) > 0 && Number(match[2]) > 0;
}

function ratioValue(value: string): number | null {
  if (!isAspectRatio(value)) return null;
  const [width, height] = value.split(":").map(Number);
  return width / height;
}

function ratioList(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback;
  const list = value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(isAspectRatio);
  return list.length ? [...new Set(list)] : fallback;
}

function platformMinWidth(aspect: string): number {
  return aspect === "3:4" ? 750 : 800;
}

function platformMinHeight(aspect: string): number {
  return aspect === "3:4" ? 1000 : 800;
}

const IMAGE_NOTE =
  "商品图需满足平台最低尺寸与比例；比例偏差超过 2% 或超过体积上限时不允许标记为可交付。";

const DETAIL_NOTE =
  "详情长图允许任意长宽比，宽度不低于 750，单文件不超过 20MB；切片需与长图同宽。";

function imageSpecs(): ChannelSpec[] {
  const list: ChannelSpec[] = [];
  for (const group of ecommercePlatformGroups()) {
    for (const platform of group.platforms) {
      const mainAspect = platform.mainAspect;
      list.push({
        id: `${platform.id}_main`,
        label: `${platform.label} · 主图`,
        kind: "image",
        platform: platform.id,
        scope: "main",
        aspect_ratios: [mainAspect],
        min_width: platformMinWidth(mainAspect),
        min_height: platformMinHeight(mainAspect),
        max_width: 0,
        max_height: 0,
        duration_min_sec: 0,
        duration_max_sec: 0,
        max_size_mb: 20,
        naming: "{product}-{channel}-{index}.{ext}",
        note: IMAGE_NOTE,
        enabled: true,
      });
      list.push({
        id: `${platform.id}_detail`,
        label: `${platform.label} · 详情页`,
        kind: "image",
        platform: platform.id,
        scope: "detail",
        aspect_ratios: [],
        min_width: 750,
        min_height: 0,
        max_width: 0,
        max_height: 0,
        duration_min_sec: 0,
        duration_max_sec: 0,
        max_size_mb: 20,
        naming: "{product}-详情-{index}.{ext}",
        note: DETAIL_NOTE,
        enabled: true,
      });
    }
  }
  return list;
}

const VIDEO_NOTE =
  "竖屏成片按渠道最低分辨率、时长与体积校验；不合规时不能人工放行交付。";

function videoSpec(input: {
  id: string;
  label: string;
  platform: string;
  min_width?: number;
  min_height?: number;
  duration_min?: number;
  duration_max?: number;
  max_size_mb?: number;
}): ChannelSpec {
  return {
    id: input.id,
    label: input.label,
    kind: "video",
    platform: input.platform,
    scope: "video",
    aspect_ratios: ["9:16"],
    min_width: input.min_width ?? 720,
    min_height: input.min_height ?? 1280,
    max_width: 0,
    max_height: 0,
    duration_min_sec: input.duration_min ?? 15,
    duration_max_sec: input.duration_max ?? 60,
    max_size_mb: input.max_size_mb ?? 200,
    naming: "{product}-{channel}-{date}.{ext}",
    note: VIDEO_NOTE,
    enabled: true,
  };
}

export const DEFAULT_CHANNEL_SPECS: ChannelSpec[] = [
  ...imageSpecs(),
  videoSpec({ id: "douyin_video", label: "抖音短视频", platform: "douyin" }),
  videoSpec({ id: "xiaohongshu_video", label: "小红书视频", platform: "xiaohongshu" }),
  videoSpec({ id: "wechat_channels_video", label: "视频号", platform: "wechat_channels" }),
  videoSpec({ id: "kuaishou_video", label: "快手视频", platform: "kuaishou" }),
  videoSpec({ id: "generic_video", label: "通用竖屏视频", platform: "" }),
];

const SPEC_MAP = new Map(DEFAULT_CHANNEL_SPECS.map((spec) => [spec.id, spec]));

export function defaultChannelSpec(id: string): ChannelSpec | null {
  return SPEC_MAP.get(id) ?? null;
}

export function channelSpecIdForPlatform(platform: string, scope: "main" | "detail"): string {
  const id = `${platform}_${scope}`;
  return SPEC_MAP.has(id) ? id : `${scope === "main" ? "taobao" : "taobao"}_${scope}`;
}

const VIDEO_PLATFORM_MAP: Record<string, string> = {
  douyin: "douyin_video",
  xiaohongshu: "xiaohongshu_video",
  kuaishou: "kuaishou_video",
  wechat_channels: "wechat_channels_video",
  wechat_store: "wechat_channels_video",
};

export function defaultVideoChannel(platform: string): string {
  return VIDEO_PLATFORM_MAP[platform] ?? "douyin_video";
}

export function applyChannelOverride(base: ChannelSpec, raw: unknown): ChannelSpec {
  const record =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const durationMin = clampSeconds(record.duration_min_sec, base.duration_min_sec);
  const durationMax = clampSeconds(record.duration_max_sec, base.duration_max_sec);
  return {
    ...base,
    enabled: typeof record.enabled === "boolean" ? record.enabled : base.enabled,
    aspect_ratios: ratioList(record.aspect_ratios, base.aspect_ratios),
    min_width: clampInt(record.min_width, base.min_width),
    min_height: clampInt(record.min_height, base.min_height),
    max_width: clampInt(record.max_width, base.max_width),
    max_height: clampInt(record.max_height, base.max_height),
    duration_min_sec: durationMax > 0 && durationMin > durationMax ? durationMax : durationMin,
    duration_max_sec: durationMax,
    max_size_mb: Math.max(1, clampInt(record.max_size_mb, base.max_size_mb)),
    naming: textOf(record.naming, base.naming, 120),
    note: textOf(record.note, base.note, 300),
  };
}

export function mergeChannelSpecs(overrides: unknown): ChannelSpec[] {
  const map =
    overrides && typeof overrides === "object" && !Array.isArray(overrides)
      ? (overrides as Record<string, unknown>)
      : {};
  return DEFAULT_CHANNEL_SPECS.map((base) =>
    map[base.id] ? applyChannelOverride(base, map[base.id]) : base,
  );
}

export function channelSpecOverrideOf(spec: ChannelSpec): ChannelSpecOverride {
  return {
    enabled: spec.enabled,
    aspect_ratios: spec.aspect_ratios,
    min_width: spec.min_width,
    min_height: spec.min_height,
    max_width: spec.max_width,
    max_height: spec.max_height,
    duration_min_sec: spec.duration_min_sec,
    duration_max_sec: spec.duration_max_sec,
    max_size_mb: spec.max_size_mb,
    naming: spec.naming,
    note: spec.note,
  };
}

export function validateChannelSpec(spec: ChannelSpec): void {
  if (!spec.id || !SPEC_MAP.has(spec.id)) throw new ChannelSpecError("未知渠道");
  if (!spec.naming.trim()) throw new ChannelSpecError("命名规则不能为空");
  if (spec.kind === "video" && spec.duration_max_sec > 0 && spec.duration_min_sec > spec.duration_max_sec) {
    throw new ChannelSpecError("最短时长不能大于最长时长");
  }
  if (spec.max_width > 0 && spec.max_width < spec.min_width) {
    throw new ChannelSpecError("最大宽度不能小于最小宽度");
  }
  if (spec.max_height > 0 && spec.max_height < spec.min_height) {
    throw new ChannelSpecError("最大高度不能小于最小高度");
  }
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function aspectMatches(width: number, height: number, allowed: string[]): string {
  if (!width || !height) return "";
  const actual = width / height;
  for (const item of allowed) {
    const target = ratioValue(item);
    if (target && Math.abs(actual - target) / target <= CHANNEL_ASPECT_TOLERANCE) return item;
  }
  return "";
}

export function validateChannelMedia(
  spec: ChannelSpec,
  media: ChannelMediaMetrics,
): ChannelValidation {
  const checks: ChannelSpecCheck[] = [
    {
      key: "enabled",
      label: "渠道启用",
      passed: spec.enabled,
      detail: spec.enabled ? "已启用" : "渠道已停用，不能作为交付渠道",
    },
    {
      key: "kind",
      label: "媒体类型",
      passed: media.kind === spec.kind,
      detail:
        media.kind === spec.kind
          ? spec.kind === "video"
            ? "视频"
            : "图片"
          : `需要${spec.kind === "video" ? "视频" : "图片"}，实际为${media.kind === "video" ? "视频" : "图片"}`,
    },
  ];

  if (spec.aspect_ratios.length) {
    const matched = aspectMatches(media.width, media.height, spec.aspect_ratios);
    checks.push({
      key: "aspect",
      label: "画面比例",
      passed: Boolean(matched),
      detail: matched
        ? `${matched} · ${media.width}×${media.height}`
        : `需 ${spec.aspect_ratios.join(" / ")}，实际 ${media.width}×${media.height}`,
    });
  } else {
    checks.push({
      key: "aspect",
      label: "画面比例",
      passed: true,
      detail: "该渠道不限比例",
    });
  }

  const widthOk = media.width >= spec.min_width && media.height >= spec.min_height;
  checks.push({
    key: "min_size",
    label: "最低分辨率",
    passed: widthOk,
    detail: widthOk
      ? `${media.width}×${media.height}`
      : `需至少 ${spec.min_width}×${spec.min_height}，实际 ${media.width}×${media.height}`,
  });

  if (spec.max_width > 0 || spec.max_height > 0) {
    const maxW = spec.max_width > 0 ? media.width <= spec.max_width : true;
    const maxH = spec.max_height > 0 ? media.height <= spec.max_height : true;
    checks.push({
      key: "max_size",
      label: "最大分辨率",
      passed: maxW && maxH,
      detail:
        maxW && maxH
          ? `${media.width}×${media.height}`
          : `需不超过 ${spec.max_width || "—"}×${spec.max_height || "—"}`,
    });
  }

  if (spec.kind === "video" && spec.duration_max_sec > 0) {
    const duration = Number(media.duration_sec ?? 0);
    const ok = duration >= spec.duration_min_sec && duration <= spec.duration_max_sec;
    checks.push({
      key: "duration",
      label: "时长",
      passed: ok,
      detail: ok
        ? `${round(duration)} 秒`
        : `需 ${spec.duration_min_sec}–${spec.duration_max_sec} 秒，实际 ${round(duration)} 秒`,
    });
  }

  const sizeBytes = Number(media.size_bytes ?? 0);
  const sizeOk = sizeBytes > 0 && sizeBytes <= spec.max_size_mb * 1024 * 1024;
  checks.push({
    key: "size",
    label: "文件体积",
    passed: sizeOk,
    detail:
      sizeBytes > 0
        ? `${round(sizeBytes / 1024 / 1024)}MB / 上限 ${spec.max_size_mb}MB`
        : "文件体积未知",
  });

  return {
    channel: spec.id,
    label: spec.label,
    checks,
    passed: checks.every((item) => item.passed),
  };
}

function sanitizeName(value: string, fallback: string): string {
  const clean = value
    .replace(/[\\/:*?"<>|\r\n\t]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 60);
  return clean || fallback;
}

export function buildChannelFileName(
  spec: ChannelSpec,
  input: { product?: string; index?: number; ext?: string; date?: Date },
): string {
  const ext = sanitizeName(input.ext ?? (spec.kind === "video" ? "mp4" : "jpg"), "bin").replace(/^\./, "");
  const date = input.date ?? new Date();
  const values: Record<string, string> = {
    product: sanitizeName(input.product ?? "商品", "商品"),
    channel: sanitizeName(spec.label, spec.id),
    index: String(Math.max(1, Math.round(input.index ?? 1))),
    date: `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(
      date.getDate(),
    ).padStart(2, "0")}`,
    ext,
  };
  const pattern = spec.naming || "{product}-{index}.{ext}";
  const name = pattern.replace(/\{(product|channel|index|date|ext)\}/g, (_, key: string) => values[key] ?? "");
  return name.replace(/\.{2,}/g, ".").slice(0, 120) || `${values.product}.${ext}`;
}

export function channelKindLabel(kind: ChannelMediaKind): string {
  return kind === "video" ? "视频" : "图片";
}

export function channelScopeLabel(scope: ChannelScope): string {
  if (scope === "video") return "视频";
  if (scope === "detail") return "详情页";
  return "主图";
}
