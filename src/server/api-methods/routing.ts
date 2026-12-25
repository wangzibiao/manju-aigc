import { asc, eq } from "drizzle-orm";

import {
  API_METHOD_SCENES,
  isApiMethodSceneCompatible,
  isApiMethodType,
  isSyncApiMethodType,
} from "@/lib/api-method-catalog";
import { loadSceneConfigs, type SceneConfig } from "@/server/ai";
import { db } from "@/server/db";
import { apiConfigs, apiMethodConfigs } from "@/server/db/schema";
import { resolveProviderApiKey } from "@/server/provider-credentials";
import {
  findImageConfig,
  listImageConfigs,
  loadImageConfigById,
} from "@/server/image";
import type { ApiMethodItem } from "@/server/api-methods/store";
import { findVideoConfig, listVideoConfigs, loadVideoConfigById } from "@/server/video";

export type ResolvedChannel = {
  provider: string;
  apiConfigId: number;
  protocol: string;
  model: string;
  config: SceneConfig;
};

export type RouteResolution = {
  channels: ResolvedChannel[];
  mode: "bound" | "routes" | "legacy";
  warnings: string[];
};

export function apiError(message: string, status = 400): Error {
  return Object.assign(new Error(message), { status });
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function sceneOfConfig(config: unknown): string {
  return asText(asRecord(config).scene);
}

async function sceneConfigOfRow(row: typeof apiConfigs.$inferSelect): Promise<SceneConfig> {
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

function toChannel(config: SceneConfig): ResolvedChannel {
  return {
    provider: config.provider,
    apiConfigId: config.id,
    protocol: config.protocol ?? "",
    model: config.model,
    config,
  };
}

function assertUsableConfig(
  method: Pick<ApiMethodItem, "type">,
  row: typeof apiConfigs.$inferSelect,
): void {
  if (!isApiMethodSceneCompatible(method.type, sceneOfConfig(row.config))) {
    throw apiError(`接口配置「${row.name}」的场景与接口方法类型不匹配`, 503);
  }
  if (row.status !== 1) {
    throw apiError(`接口配置「${row.name}」已停用，请联系管理员`, 503);
  }
  if (!row.baseUrl.trim()) {
    throw apiError(`接口配置「${row.name}」缺少接口地址，请联系管理员`, 503);
  }
}

async function channelForConfigRow(
  method: ApiMethodItem,
  row: typeof apiConfigs.$inferSelect,
): Promise<ResolvedChannel> {
  assertUsableConfig(method, row);
  if (method.type === "image") {
    const config = await loadImageConfigById(row.id);
    if (!config) throw apiError("接口方法绑定的接口配置不可用", 503);
    return toChannel(config);
  }
  if (method.type === "video") {
    const config = await loadVideoConfigById(row.id);
    if (!config) throw apiError("接口方法绑定的接口配置不可用", 503);
    return toChannel(config);
  }
  return toChannel(await sceneConfigOfRow(row));
}

async function resolveSingleBound(
  method: ApiMethodItem,
  configId: number,
): Promise<ResolvedChannel> {
  const [row] = await db.select().from(apiConfigs).where(eq(apiConfigs.id, configId)).limit(1);
  if (!row) {
    throw apiError(
      `接口方法绑定的接口配置不存在（ID ${configId}），请联系管理员重新绑定`,
      503,
    );
  }
  return channelForConfigRow(method, row);
}

async function resolveRouteChannels(
  method: ApiMethodItem,
  routeRows: (typeof apiMethodConfigs.$inferSelect)[],
): Promise<RouteResolution> {
  const enabledRows = routeRows.filter((route) => route.status === 1);
  if (!enabledRows.length) {
    throw apiError(`接口方法「${method.name}」的所有路由均已停用，请联系管理员`, 503);
  }
  const channels: ResolvedChannel[] = [];
  const warnings: string[] = [];
  for (const route of enabledRows) {
    try {
      channels.push(await resolveSingleBound(method, route.configId));
    } catch (cause) {
      if (cause && typeof cause === "object" && "status" in cause) {
        warnings.push(cause instanceof Error ? cause.message : `路由配置 #${route.configId} 不可用`);
        continue;
      }
      throw cause;
    }
  }
  if (!channels.length) {
    throw apiError(
      `接口方法「${method.name}」暂无可用的上游渠道：${warnings.join("；")}`,
      503,
    );
  }
  return {
    channels,
    mode: routeRows.length > 1 ? "routes" : "bound",
    warnings,
  };
}

async function resolveLegacyChannel(method: ApiMethodItem): Promise<ResolvedChannel> {
  const provider = method.provider.trim();
  if (method.type === "image") {
    const config = provider
      ? await findImageConfig(provider)
      : ((await listImageConfigs())[0] ?? null);
    if (!config) throw apiError("未配置可用的图片服务商，请先在后台接口配置中添加", 503);
    return toChannel(config);
  }
  if (method.type === "video") {
    const config = provider
      ? await findVideoConfig(provider)
      : ((await listVideoConfigs())[0] ?? null);
    if (!config) throw apiError("未配置可用的视频服务商，请先在后台接口配置中添加", 503);
    return toChannel(config);
  }
  const type = isApiMethodType(method.type) ? method.type : "text";
  const scene = API_METHOD_SCENES[type][0];
  const configs = await loadSceneConfigs(scene);
  const matched =
    provider && provider !== "local"
      ? configs.find(
          (config) => config.provider === provider || String(config.id) === provider,
        ) ?? null
      : configs[0] ?? null;
  if (!matched) {
    if (provider && provider !== "local") {
      throw apiError(`未找到可用的「${provider}」渠道，请在接口方法中绑定接口配置`, 503);
    }
    throw apiError(`未配置可用的「${scene}」渠道，请先在后台接口配置中添加`, 503);
  }
  return toChannel(matched);
}

/**
 * 解析接口方法的候选渠道（按优先级升序）：
 * 1. api_method_configs 中启用路由（多路由自动跳过不可用项，形成主备顺序）
 * 2. 无路由行时回退 api_methods.api_config_id 单绑定
 * 3. 仍未绑定时按旧规则（provider / scene 首条）自动匹配
 */
export async function resolveMethodChannels(method: ApiMethodItem): Promise<RouteResolution> {
  const routeRows = await db
    .select()
    .from(apiMethodConfigs)
    .where(eq(apiMethodConfigs.methodId, method.id))
    .orderBy(asc(apiMethodConfigs.priority), asc(apiMethodConfigs.id));
  if (routeRows.length > 0) {
    return resolveRouteChannels(method, routeRows);
  }
  if (method.apiConfigId !== null) {
    const channel = await resolveSingleBound(method, method.apiConfigId);
    return { channels: [channel], mode: "bound", warnings: [] };
  }
  try {
    const channel = await resolveLegacyChannel(method);
    return { channels: [channel], mode: "legacy", warnings: [] };
  } catch (cause) {
    if (cause && typeof cause === "object" && "status" in cause) throw cause;
    throw apiError(cause instanceof Error ? cause.message : "服务商配置不可用", 400);
  }
}

export async function resolveMethodChannel(method: ApiMethodItem): Promise<ResolvedChannel> {
  const resolved = await resolveMethodChannels(method);
  return resolved.channels[0];
}

export function isSyncMethod(method: Pick<ApiMethodItem, "type">): boolean {
  return isSyncApiMethodType(method.type);
}
