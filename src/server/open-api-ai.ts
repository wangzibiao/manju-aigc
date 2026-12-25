import { isSyncMethod, resolveMethodChannels } from "@/server/api-methods/routing";
import { vendorLabelForProvider } from "@/lib/provider-labels";
import type { CostUsage } from "@/server/cost-pricing";
import { aiTasks } from "@/server/db/schema";
import {
  methodPricingFromRow,
  prechargeMethodPoints,
  summarizeMethodPricing,
} from "@/server/method-pricing";
import { requireOpenApiOwner, type OpenApiClient, type OpenApiLogContext } from "@/server/open-api";
import { executeSyncOpenApiMethod } from "@/server/open-api-ai-sync";
import { parseOpenApiId } from "@/server/open-api-production";
import { consumeRateLimit } from "@/server/rate-limit";
import {
  getApiMethodByKey,
  listEnabledApiMethods,
  toApiMethodItem,
  type ApiMethodItem,
} from "@/server/api-methods/store";
import { enqueueTask, getTaskForUser, submitTaskNow } from "@/server/tasks";

type AiTaskRow = typeof aiTasks.$inferSelect;

function apiError(message: string, status = 400): Error {
  return Object.assign(new Error(message), { status });
}

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

export function serializePublicApiMethod(item: ApiMethodItem) {
  return {
    req_key: item.key,
    name: item.name,
    category: item.category,
    description: item.description,
    type: item.type,
    capability: item.capability,
    billing_mode: item.billingMode,
    point: item.point,
    unit: item.unit,
    price_tiers: item.priceTiers,
    price_rules: item.priceRules,
    dynamic_rules: item.dynamicRules,
    pricing_summary: summarizeMethodPricing(methodPricingFromRow(item)),
    qps: item.qps,
    request_schema: item.requestSchema,
    response_schema: item.responseSchema,
    content: item.content,
  };
}

export async function getPublicApiMethods(
  reqKey?: string,
  log: OpenApiLogContext = {},
) {
  const key = (reqKey ?? "").trim();
  if (!key) {
    const items = await listEnabledApiMethods();
    return items.map(serializePublicApiMethod);
  }
  log.methodKey = key;
  const row = await getApiMethodByKey(key);
  if (!row || row.status !== 1) throw apiError("接口方法不存在或已停用", 404);
  return [serializePublicApiMethod(toApiMethodItem(row))];
}

export function serializeOpenApiAiTask(row: AiTaskRow) {
  const options = (row.options ?? {}) as Record<string, unknown>;
  const result = options.result;
  return {
    task_id: row.id,
    req_key: typeof options.api_method_key === "string" ? options.api_method_key : "",
    state: row.state,
    progress: row.progress,
    prompt: row.prompt,
    assets: Array.isArray(row.assets) ? row.assets : [],
    ...(result !== undefined && result !== null ? { result } : {}),
    message: row.message,
    error: row.error,
    points_charged: row.pointsCharged,
    points_refunded: row.pointsRefunded,
    created_at: iso(row.createTime),
    updated_at: iso(row.updateTime),
    finished_at: iso(row.finishedAt),
  };
}

const QPS_WINDOW_MS = 1_000;

async function checkMethodQps(clientId: number, methodKey: string, qps: number): Promise<void> {
  if (!Number.isFinite(qps) || qps <= 0) return;
  const allowed = await consumeRateLimit(
    `qps:${clientId}:${methodKey}`,
    Math.floor(qps),
    QPS_WINDOW_MS,
  );
  if (!allowed) throw apiError("调用频率超过该接口方法的 QPS 限制", 429);
}

function readString(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function readReferenceUrls(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw apiError("reference_urls 必须是字符串数组");
  if (value.some((item) => typeof item !== "string")) {
    throw apiError("reference_urls 必须全部是字符串");
  }
  const urls = value
    .map((item) => (item as string).trim())
    .filter(Boolean);
  if (urls.length > 8) throw apiError("参考图最多 8 张");
  if (urls.some((item) => item.length > 2048)) throw apiError("参考图链接过长");
  return urls;
}

function readOptionalInteger(
  value: unknown,
  label: string,
  min: number,
  max: number,
): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw apiError(`${label}必须是 ${min}-${max} 的整数`);
  }
  return parsed;
}

function computePoints(
  method: ApiMethodItem,
  usage: CostUsage,
): { points: number; pricing: ReturnType<typeof methodPricingFromRow> } {
  const pricing = methodPricingFromRow(method);
  if (pricing.mode === "per_second" && !usage.seconds) {
    throw apiError("按秒计费的方法必须在 data.duration 中传入视频时长（秒）");
  }
  const points = prechargeMethodPoints(pricing, usage, new Date()).points;
  return { points, pricing };
}

export async function createOpenApiAiTask(
  client: OpenApiClient,
  body: Record<string, unknown>,
  log: OpenApiLogContext = {},
) {
  const userId = requireOpenApiOwner(client);
  const reqKey = readString(body.req_key ?? body.reqKey, 64);
  if (!reqKey) throw apiError("缺少 req_key");
  log.methodKey = reqKey;
  const rawData = body.data;
  if (!rawData || typeof rawData !== "object" || Array.isArray(rawData)) {
    throw apiError("data 必须是 JSON 对象");
  }
  const data = rawData as Record<string, unknown>;

  const row = await getApiMethodByKey(reqKey);
  if (!row || row.status !== 1) throw apiError("接口方法不存在或已停用", 404);
  const method = toApiMethodItem(row);
  log.methodKey = method.key;
  await checkMethodQps(client.id, method.key, method.qps);

  const idempotencyKey = readString(body.idempotency_key ?? body.idempotencyKey, 64);
  const channelsResult = await resolveMethodChannels(method);
  const channels = channelsResult.channels;
  const channel = channels[0];
  log.apiConfigId = channel.apiConfigId;

  if (isSyncMethod(method)) {
    const syncTask = await executeSyncOpenApiMethod({
      userId,
      clientId: client.id,
      method,
      data,
      idempotencyKey,
      channels,
      onChannelUsed: (configId) => {
        log.apiConfigId = configId;
      },
    });
    return serializeOpenApiAiTask(syncTask);
  }

  const prompt = readString(data.prompt, 4000);
  if (!prompt) throw apiError("data.prompt 不能为空");

  const referenceUrls = readReferenceUrls(data.reference_urls ?? data.referenceUrls);
  const aspectRatio = readString(data.aspect_ratio ?? data.aspectRatio, 32);
  const resolution = readString(data.resolution, 32);
  const negativePrompt = readString(data.negative_prompt ?? data.negativePrompt, 2000);
  const duration = readOptionalInteger(data.duration, "duration", 1, 600);
  const count =
    method.type === "image"
      ? readOptionalInteger(data.count, "count", 1, 10)
      : undefined;
  const usage: CostUsage = {
    resolution: resolution || undefined,
    seconds: duration,
    images: method.type === "image" ? (count ?? 1) : undefined,
    units: method.type === "video" ? duration : (count ?? 1),
    unitLabel: method.type === "video" ? "second" : "image",
  };
  const { points, pricing } = computePoints(method, usage);

  const taskOptions: Record<string, unknown> = {
    api_method_key: method.key,
    api_config_id: channel.apiConfigId,
    api_config_name: channel.config.name,
    api_vendor: vendorLabelForProvider(channel.provider),
    route_config_ids: channels.map((item) => item.apiConfigId),
  };
  if (aspectRatio) taskOptions.aspect_ratio = aspectRatio;
  if (resolution) taskOptions.resolution = resolution;
  if (negativePrompt) taskOptions.negative_prompt = negativePrompt;
  if (duration !== undefined) taskOptions.duration = duration;
  if (count !== undefined) taskOptions.count = count;
  if (referenceUrls.length) taskOptions.reference_urls = referenceUrls;

  let task: AiTaskRow;
  try {
    task = await enqueueTask({
      userId,
      type: method.type === "video" ? "video" : "image",
      provider: channel.provider,
      apiConfigId: channel.apiConfigId,
      protocol: channel.protocol,
      model: channel.model,
      prompt,
      options: taskOptions,
      referenceUrls,
      source: "openapi",
      sourceId: String(client.id),
      idempotencyKey: idempotencyKey || undefined,
      billing:
        points > 0 || pricing.point > 0
          ? {
              points,
              scene: method.key,
              remark: `开放接口 · ${method.name}`,
              pricing,
              usage,
            }
          : undefined,
    });
  } catch (cause) {
    if (cause instanceof Error && cause.message === "点数余额不足") {
      throw apiError("点数余额不足", 400);
    }
    throw cause;
  }

  const existingKey =
    typeof (task.options as Record<string, unknown> | null)?.api_method_key === "string"
      ? String((task.options as Record<string, unknown>).api_method_key)
      : "";
  if (idempotencyKey && existingKey && existingKey !== method.key) {
    throw apiError("idempotency_key 已被其他接口方法使用", 409);
  }

  const submitted = await submitTaskNow(task.id);
  const finalTask = submitted ?? task;
  log.apiConfigId = finalTask.apiConfigId ?? log.apiConfigId ?? null;
  return serializeOpenApiAiTask(finalTask);
}

export async function getOpenApiAiTask(
  client: OpenApiClient,
  rawId: string,
  reqKey?: string,
  log: OpenApiLogContext = {},
) {
  const userId = requireOpenApiOwner(client);
  const taskId = parseOpenApiId(rawId, "任务标识");
  const row = await getTaskForUser(taskId, userId);
  if (!row || row.source !== "openapi") throw apiError("任务不存在", 404);
  const options = (row.options ?? {}) as Record<string, unknown>;
  const methodKey = typeof options.api_method_key === "string" ? options.api_method_key : "";
  const expected = (reqKey ?? "").trim();
  if (expected && methodKey !== expected) throw apiError("任务不存在", 404);
  log.methodKey = expected || methodKey;
  log.apiConfigId = row.apiConfigId ?? null;
  return serializeOpenApiAiTask(row);
}
