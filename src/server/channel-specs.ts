import { eq } from "drizzle-orm";
import sharp from "sharp";

import {
  CHANNEL_SPEC_SETTING_KEY,
  ChannelSpecError,
  applyChannelOverride,
  channelSpecOverrideOf,
  defaultChannelSpec,
  mergeChannelSpecs,
  validateChannelMedia,
  validateChannelSpec,
  type ChannelSpec,
  type ChannelSpecCheck,
  type ChannelSpecOverrideMap,
} from "@/lib/channel-specs";
import { db } from "@/server/db";
import { siteSettings } from "@/server/db/schema";
import { loadMediaBuffer } from "@/server/production/media";

const MAX_VALIDATE_ITEMS = 20;
// 渠道规格几乎不变，Recipe 每次动作都会重建视图；缓存避免远端池化库每次多一次往返。
const OVERRIDE_CACHE_MS = 10_000;
let overrideCache: { at: number; value: ChannelSpecOverrideMap } | null = null;

function parseOverrides(value: string | undefined): ChannelSpecOverrideMap {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as ChannelSpecOverrideMap)
      : {};
  } catch {
    return {};
  }
}

async function readOverrides(): Promise<ChannelSpecOverrideMap> {
  if (overrideCache && Date.now() - overrideCache.at < OVERRIDE_CACHE_MS) {
    return overrideCache.value;
  }
  try {
    const [row] = await db
      .select({ value: siteSettings.value })
      .from(siteSettings)
      .where(eq(siteSettings.key, CHANNEL_SPEC_SETTING_KEY))
      .limit(1);
    const value = parseOverrides(row?.value);
    overrideCache = { at: Date.now(), value };
    return value;
  } catch {
    return overrideCache?.value ?? {};
  }
}

export async function listChannelSpecs(): Promise<ChannelSpec[]> {
  return mergeChannelSpecs(await readOverrides());
}

export async function getChannelSpec(id: string): Promise<ChannelSpec | null> {
  const clean = id.trim();
  if (!clean) return null;
  const specs = await listChannelSpecs();
  return specs.find((spec) => spec.id === clean) ?? null;
}

export async function saveChannelSpec(id: string, patch: unknown): Promise<ChannelSpec> {
  const base = defaultChannelSpec(id);
  if (!base) throw new ChannelSpecError("未知渠道");
  const merged = applyChannelOverride(base, patch);
  validateChannelSpec(merged);
  const overrides = await readOverrides();
  overrides[id] = channelSpecOverrideOf(merged);
  await db
    .insert(siteSettings)
    .values({
      key: CHANNEL_SPEC_SETTING_KEY,
      value: JSON.stringify(overrides),
      updateTime: new Date(),
    })
    .onConflictDoUpdate({
      target: siteSettings.key,
      set: { value: JSON.stringify(overrides), updateTime: new Date() },
    });
  overrideCache = { at: Date.now(), value: overrides };
  return merged;
}

export type ChannelImageItem = {
  url: string;
  checks: ChannelSpecCheck[];
  passed: boolean;
  error: string;
};

export type ChannelImageValidation = {
  channel: string;
  label: string;
  passed: boolean;
  items: ChannelImageItem[];
  failures: string[];
};

async function probeImage(url: string): Promise<{ width: number; height: number; size_bytes: number }> {
  const buffer = await loadMediaBuffer(url);
  const meta = await sharp(buffer).metadata();
  return {
    width: Number(meta.width ?? 0),
    height: Number(meta.height ?? 0),
    size_bytes: buffer.byteLength,
  };
}

export async function validateChannelImages(input: {
  channel: string;
  urls: string[];
}): Promise<ChannelImageValidation> {
  const spec = await getChannelSpec(input.channel);
  if (!spec) throw new ChannelSpecError("未知渠道规格");
  if (spec.kind !== "image") throw new ChannelSpecError("该渠道规格不是图片渠道");
  const urls = input.urls.filter(Boolean).slice(0, MAX_VALIDATE_ITEMS);
  if (!urls.length) throw new ChannelSpecError("没有可校验的图片");

  const items: ChannelImageItem[] = [];
  for (let index = 0; index < urls.length; index += 1) {
    const url = urls[index]!;
    try {
      const metrics = await probeImage(url);
      const validation = validateChannelMedia(spec, {
        kind: "image",
        width: metrics.width,
        height: metrics.height,
        size_bytes: metrics.size_bytes,
      });
      items.push({
        url,
        checks: validation.checks,
        passed: validation.passed,
        error: "",
      });
    } catch (cause) {
      const error = cause instanceof Error ? cause.message.slice(0, 120) : "图片读取失败";
      items.push({
        url,
        checks: [
          { key: "probe", label: "图片读取", passed: false, detail: `第 ${index + 1} 张：${error}` },
        ],
        passed: false,
        error,
      });
    }
  }

  const failures: string[] = [];
  items.forEach((item, index) => {
    const failed = item.checks.filter((check) => !check.passed);
    if (failed.length) {
      failures.push(
        `第 ${index + 1} 张：${failed.map((check) => `${check.label} ${check.detail}`).join("；")}`,
      );
    }
  });
  return {
    channel: spec.id,
    label: spec.label,
    passed: items.length > 0 && items.every((item) => item.passed),
    items,
    failures,
  };
}
