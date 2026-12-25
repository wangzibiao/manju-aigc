import { eq } from "drizzle-orm";

import { AiError, loadSceneConfigs, type SceneConfig } from "@/server/ai";
import { db } from "@/server/db";
import { apiConfigs } from "@/server/db/schema";
import { resolveProviderApiKey } from "@/server/provider-credentials";
import { channelFromConfig, pollGenerate, submitGenerate } from "@/server/providers";

const VIDEO_SCENES = ["video_generate", "video_generate_jimeng"];

export type VideoConfig = SceneConfig;

export type VideoAsset = { url: string; mime: string; file_name: string };

export type VideoRequest = {
  prompt: string;
  aspectRatio?: string;
  duration?: number;
  resolution?: string;
  referenceUrls?: string[];
};

export type VideoTaskState = {
  taskId: string;
  state: "running" | "succeeded" | "failed";
  progress: number;
  assets: VideoAsset[];
  message: string;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function listVideoConfigs(): Promise<VideoConfig[]> {
  const groups = await Promise.all(VIDEO_SCENES.map((scene) => loadSceneConfigs(scene)));
  const seen = new Set<number>();
  const configs: VideoConfig[] = [];
  for (const config of groups.flat()) {
    if (seen.has(config.id)) continue;
    seen.add(config.id);
    configs.push(config);
  }
  return configs.sort((a, b) => a.priority - b.priority || a.id - b.id);
}

export async function listVideoProviders() {
  const configs = await listVideoConfigs();
  return configs.map((config) => ({
    id: config.id,
    provider: config.provider,
    name: config.name || config.provider,
    model: config.model,
  }));
}

/** 按用户选择精确取配置；未传时取第一条，不做跨服务商自动回落。 */
export async function findVideoConfig(provider: string): Promise<VideoConfig | null> {
  const configs = await listVideoConfigs();
  const target = provider.trim();
  // 只有用户明确选择服务商时才调用真实接口，避免无提示地产生外部消耗。
  if (!target || target === "local") return null;
  const matched =
    configs.find((config) => config.provider === target) ??
    configs.find((config) => String(config.id) === target);
  if (!matched) throw new AiError("所选视频服务商未配置或已停用，请刷新后重新选择");
  return matched;
}

export async function loadVideoConfigById(id: number): Promise<VideoConfig | null> {
  const [row] = await db.select().from(apiConfigs).where(eq(apiConfigs.id, id)).limit(1);
  if (!row) return null;
  const config = asRecord(row.config);
  const apiKey = await resolveProviderApiKey(row.provider, row.apiKey);
  return {
    id: row.id,
    name: row.name,
    provider: row.provider,
    endpoint: row.baseUrl.trim(),
    apiKey,
    model: row.model.trim(),
    priority: Number(config.priority ?? 0) || 0,
    extra: asText(config.extra),
    protocol: asText(config.protocol),
    params: asRecord(config.params),
  };
}

export async function createVideoTask(
  config: VideoConfig,
  input: VideoRequest,
): Promise<VideoTaskState> {
  if (!config.model) throw new AiError("后台未填写视频模型 ID");
  const channel = channelFromConfig(config, "video.generate");
  const outcome = await submitGenerate(channel, {
    capability: "video.generate",
    prompt: input.prompt,
    aspectRatio: input.aspectRatio,
    duration: input.duration,
    resolution: input.resolution,
    referenceUrls: input.referenceUrls,
  });
  return {
    taskId: outcome.providerTaskId,
    state: outcome.status,
    progress: outcome.progress,
    assets: outcome.assets,
    message: outcome.message,
  };
}

export async function pollVideoTask(
  config: VideoConfig,
  taskId: string,
): Promise<VideoTaskState> {
  const channel = channelFromConfig(config, "video.generate");
  const outcome = await pollGenerate(channel, taskId);
  if (outcome.status === "failed") {
    return { taskId, state: "failed", progress: 100, assets: [], message: outcome.error };
  }
  return {
    taskId,
    state: outcome.status,
    progress: outcome.progress,
    assets: outcome.status === "succeeded" ? outcome.assets : [],
    message: outcome.message,
  };
}
