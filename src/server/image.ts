import { eq } from "drizzle-orm";

import { AiError, loadSceneConfigs, type SceneConfig } from "@/server/ai";
import { db } from "@/server/db";
import { apiConfigs } from "@/server/db/schema";
import { resolveProviderApiKey } from "@/server/provider-credentials";
import { channelFromConfig, pollGenerate, submitGenerate } from "@/server/providers";

const IMAGE_SCENES = ["image_generate"];

export type ImageConfig = SceneConfig;

export type ImageAsset = { url: string; mime: string; file_name: string };

export type ImageRequest = {
  prompt: string;
  aspectRatio?: string;
  resolution?: string;
  count?: number;
  referenceUrls?: string[];
  negativePrompt?: string;
};

export type ImageTaskState = {
  taskId: string;
  state: "running" | "succeeded" | "failed";
  progress: number;
  assets: ImageAsset[];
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

export async function listImageConfigs(): Promise<ImageConfig[]> {
  const groups = await Promise.all(IMAGE_SCENES.map((scene) => loadSceneConfigs(scene)));
  const seen = new Set<number>();
  const configs: ImageConfig[] = [];
  for (const config of groups.flat()) {
    if (seen.has(config.id)) continue;
    seen.add(config.id);
    configs.push(config);
  }
  return configs.sort((a, b) => a.priority - b.priority || a.id - b.id);
}

export async function listImageProviders() {
  const configs = await listImageConfigs();
  return configs.map((config) => ({
    id: config.id,
    provider: config.provider,
    name: config.name || config.provider,
    model: config.model,
  }));
}

/**
 * 图片场景按优先级自动取第一条：用户点「生成」即视为同意调用图片模型，
 * 未配置任何图片接口时返回 null，调用方走本地占位。
 */
export async function findImageConfig(provider: string): Promise<ImageConfig | null> {
  const configs = await listImageConfigs();
  if (!configs.length) return null;
  const target = provider.trim();
  if (!target || target === "local") return configs[0];
  const matched =
    configs.find((config) => config.provider === target) ??
    configs.find((config) => String(config.id) === target);
  if (!matched) throw new AiError("所选图片服务商未配置或已停用，请刷新后重新选择");
  return matched;
}

export async function loadImageConfigById(id: number): Promise<ImageConfig | null> {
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

export async function createImageTask(
  config: ImageConfig,
  input: ImageRequest,
): Promise<ImageTaskState> {
  if (!config.model) throw new AiError("后台未填写图片模型 ID");
  const channel = channelFromConfig(config, "image.generate");
  const outcome = await submitGenerate(channel, {
    capability: "image.generate",
    prompt: input.prompt,
    negativePrompt: input.negativePrompt,
    aspectRatio: input.aspectRatio,
    resolution: input.resolution,
    count: input.count,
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

export async function pollImageTask(
  config: ImageConfig,
  taskId: string,
): Promise<ImageTaskState> {
  const channel = channelFromConfig(config, "image.generate");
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
