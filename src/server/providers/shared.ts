import {
  ASPECT_RATIO_SPECS,
  DEFAULT_IMAGE_ASPECT_RATIO,
  DEFAULT_VIDEO_ASPECT_RATIO,
  parseAspectRatio,
} from "@/lib/aspect-ratios";
import { AiError } from "@/server/ai";
import type { SceneConfig } from "@/server/ai";
import type { AiAsset, Channel, PollOutcome, ProviderParams, SubmitOutcome } from "./types";

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

const PARAM_ALIASES: Record<string, keyof ProviderParams> = {
  submit_path: "submitPath",
  poll_path: "pollPath",
  poll_method: "pollMethod",
  async_header: "asyncHeader",
  poll_interval_ms: "pollIntervalMs",
  deadline_ms: "deadlineMs",
  image_param: "imageParam",
  image_array: "imageArray",
  image_model: "imageModel",
  negative_prompt: "negativePrompt",
  query_url: "queryUrl",
  state_map: "stateMap",
  media_type: "mediaType",
};

/** 兼容旧 `extra`（JSON 字符串）与新 `config.params`（对象），统一为 camelCase。 */
export function paramsOf(config: Pick<SceneConfig, "extra" | "params">): ProviderParams {
  const merged: Record<string, unknown> = {};
  if (config.extra) {
    try {
      Object.assign(merged, asRecord(JSON.parse(config.extra)));
    } catch {
      // extra 不是合法 JSON 时忽略
    }
  }
  Object.assign(merged, asRecord(config.params));

  const params: ProviderParams = {};
  for (const [key, value] of Object.entries(merged)) {
    const alias = PARAM_ALIASES[key] ?? key;
    (params as Record<string, unknown>)[alias] = value;
  }
  return params;
}

export function channelOf(config: SceneConfig, protocol: string): Channel {
  return {
    id: config.id,
    name: config.name,
    provider: config.provider,
    model: config.model,
    protocol,
    endpoint: config.endpoint,
    apiKey: config.apiKey,
    submitTimeoutMs: 120_000,
    pollTimeoutMs: 30_000,
    params: paramsOf(config),
  };
}

export function headersOf(channel: Channel, json: boolean, asyncTask = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (json) headers["Content-Type"] = "application/json";
  if (asyncTask) headers["X-DashScope-Async"] = "enable";
  const extraHeader = channel.params.asyncHeader ?? "";
  if (asyncTask && extraHeader) {
    const [key, ...rest] = extraHeader.split(":");
    if (key && rest.length) headers[key.trim()] = rest.join(":").trim();
  }
  if (channel.apiKey && channel.params.auth !== "none") {
    if (channel.params.auth === "x-api-key") {
      headers["x-api-key"] = channel.apiKey;
    } else {
      headers.Authorization = `Bearer ${channel.apiKey}`;
    }
  }
  return headers;
}

export function joinUrl(endpoint: string, path: string): string {
  if (!path) return endpoint.trim();
  if (/^https?:\/\//i.test(path)) return path;
  try {
    return new URL(path, endpoint).toString();
  } catch {
    return `${endpoint.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
  }
}

export function appendTaskId(endpoint: string, taskId: string): string {
  return `${endpoint.replace(/\/+$/, "")}/${encodeURIComponent(taskId)}`;
}

export function dashscopeTaskUrl(endpoint: string, taskId: string): string {
  try {
    return new URL(`/api/v1/tasks/${encodeURIComponent(taskId)}`, endpoint).toString();
  } catch {
    return appendTaskId(endpoint, taskId);
  }
}

/** 先替换 {id} 再做 URL 解析，避免占位符被编码成 %7Bid%7D。 */
export function pollUrlOfPath(endpoint: string, path: string, taskId: string): string {
  return joinUrl(endpoint, path.replace("{id}", encodeURIComponent(taskId)));
}

export function imagePollUrl(channel: Channel, taskId: string): string {
  if (channel.params.queryUrl) {
    const template = channel.params.queryUrl;
    return template.includes("{id}")
      ? template.replace("{id}", encodeURIComponent(taskId))
      : `${template}${template.includes("?") ? "&" : "?"}task_id=${encodeURIComponent(taskId)}`;
  }
  if (channel.params.pollPath) {
    return pollUrlOfPath(channel.endpoint, channel.params.pollPath, taskId);
  }
  try {
    const url = new URL(channel.endpoint);
    if (/\/services\/aigc\//i.test(url.pathname)) return dashscopeTaskUrl(channel.endpoint, taskId);
    return appendTaskId(channel.endpoint, taskId);
  } catch {
    return appendTaskId(channel.endpoint, taskId);
  }
}

export function videoPollUrl(channel: Channel, taskId: string): string {
  if (channel.params.pollPath) {
    return pollUrlOfPath(channel.endpoint, channel.params.pollPath, taskId);
  }
  if (/video-synthesis|\/services\/aigc\//i.test(channel.endpoint)) {
    return dashscopeTaskUrl(channel.endpoint, taskId);
  }
  return appendTaskId(channel.endpoint, taskId);
}

export function taskIdOf(payload: Record<string, unknown>): string {
  const data = asRecord(payload.data);
  return (
    asText(payload.id) ||
    asText(payload.task_id) ||
    asText(asRecord(payload.output).task_id) ||
    asText(data.id) ||
    asText(data.task_id)
  );
}

function mappedState(raw: string, stateMap?: Record<string, string>): string {
  if (!stateMap) return raw;
  for (const [key, value] of Object.entries(stateMap)) {
    if (key.trim().toLowerCase() === raw) return asText(value).toLowerCase();
  }
  return raw;
}

export function stateOf(
  payload: Record<string, unknown>,
  stateMap?: Record<string, string>,
): "running" | "succeeded" | "failed" {
  const raw = mappedState(
    (
      asText(payload.status) ||
      asText(payload.state) ||
      asText(payload.task_status) ||
      asText(asRecord(payload.output).task_status) ||
      asText(asRecord(payload.data).status)
    ).toLowerCase(),
    stateMap,
  );
  if (["succeeded", "success", "completed", "complete", "done", "finished"].includes(raw)) {
    return "succeeded";
  }
  if (["failed", "failure", "error", "canceled", "cancelled"].includes(raw)) return "failed";
  return "running";
}

export function messageOf(payload: Record<string, unknown>, label: string): string {
  const error = asRecord(payload.error);
  return (
    asText(error.message) ||
    asText(payload.message) ||
    asText(payload.msg) ||
    asText(asRecord(payload.output).message) ||
    asText(asRecord(payload.data).message) ||
    asText(asRecord(payload.data).error) ||
    (stateOf(payload) === "failed" ? `${label}返回失败状态` : "")
  );
}

const VIDEO_URL_KEYS = [
  "video_url",
  "videoUrl",
  "videoURL",
  "download_url",
  "downloadUrl",
  "output_url",
  "outputUrl",
  "result_url",
  "resultUrl",
  "mp4_url",
  "url",
];

function pickVideoUrl(node: unknown, depth = 0): string {
  if (depth > 6) return "";
  if (Array.isArray(node)) {
    for (const item of node) {
      const url = pickVideoUrl(item, depth + 1);
      if (url) return url;
    }
    return "";
  }
  const record = asRecord(node);
  for (const key of VIDEO_URL_KEYS) {
    const value = record[key];
    if (typeof value !== "string" || !/^https?:\/\//i.test(value)) continue;
    const lower = key.toLowerCase();
    if (
      lower.includes("video") ||
      lower.includes("mp4") ||
      /\.(mp4|mov|webm|m3u8)(\?|$)/i.test(value)
    ) {
      return value;
    }
  }
  for (const value of Object.values(record)) {
    if (!value || typeof value !== "object") continue;
    const url = pickVideoUrl(value, depth + 1);
    if (url) return url;
  }
  return "";
}

export function videoAssetsOf(payload: Record<string, unknown>): AiAsset[] {
  const url = pickVideoUrl(payload);
  if (!url) return [];
  let fileName = "video.mp4";
  try {
    const base = new URL(url).pathname.split("/").filter(Boolean).pop() || "";
    if (/\.(mp4|mov|webm|m3u8)$/i.test(base)) fileName = base;
  } catch {
    // keep default name
  }
  return [
    {
      url,
      mime: /\.mov(\?|$)/i.test(url) ? "video/quicktime" : "video/mp4",
      file_name: fileName,
    },
  ];
}

function mimeOf(url: string): string {
  if (/^data:image\//i.test(url)) return url.slice(5, url.indexOf(";")) || "image/png";
  if (/\.jpe?g(\?|$)/i.test(url)) return "image/jpeg";
  if (/\.webp(\?|$)/i.test(url)) return "image/webp";
  if (/\.gif(\?|$)/i.test(url)) return "image/gif";
  return "image/png";
}

function imageFileNameOf(url: string, index: number): string {
  try {
    const base = new URL(url).pathname.split("/").filter(Boolean).pop() || "";
    return /\.(png|jpe?g|webp|gif)$/i.test(base) ? base : `image-${index}.png`;
  } catch {
    return `image-${index}.png`;
  }
}

function pushAsset(assets: AiAsset[], raw: string): void {
  const url = raw.trim();
  if (!url) return;
  if (!/^https?:\/\//i.test(url) && !/^data:image\//i.test(url)) return;
  if (assets.some((asset) => asset.url === url)) return;
  const index = assets.length + 1;
  assets.push({ url, mime: mimeOf(url), file_name: imageFileNameOf(url, index) });
}

export function imageAssetsOf(payload: Record<string, unknown>): AiAsset[] {
  const assets: AiAsset[] = [];
  const output = asRecord(payload.output);

  const fromEntries = (value: unknown) => {
    if (!Array.isArray(value)) return;
    for (const entry of value) {
      const record = asRecord(entry);
      pushAsset(assets, asText(record.url));
      pushAsset(assets, asText(record.image_url));
      pushAsset(assets, asText(record.image));
      const b64 = asText(record.b64_json) || asText(record.b64_image) || asText(record.base64);
      if (b64) pushAsset(assets, `data:image/png;base64,${b64}`);
      const nested = asRecord(record.image_url);
      pushAsset(assets, asText(nested.url));
    }
  };

  fromEntries(payload.data);
  fromEntries(asRecord(payload.data).images);
  fromEntries(payload.images);
  fromEntries(payload.results);
  fromEntries(output.results);
  fromEntries(output.images);
  fromEntries(output.data);

  for (const choice of Array.isArray(output.choices) ? output.choices : []) {
    const content = asRecord(asRecord(choice).message).content;
    if (Array.isArray(content)) {
      for (const part of content) {
        const record = asRecord(part);
        pushAsset(assets, asText(record.image));
        pushAsset(assets, asText(asRecord(record.image_url).url));
      }
    }
    fromMessageImages(assets, asRecord(asRecord(choice).message));
  }

  return assets;
}

function fromMessageImages(assets: AiAsset[], message: Record<string, unknown>): void {
  if (!Array.isArray(message.images)) return;
  for (const entry of message.images) {
    const record = asRecord(entry);
    pushAsset(assets, asText(record.url));
    pushAsset(assets, asText(record.image_url));
  }
}

export function submitOutcomeOf(
  payload: Record<string, unknown>,
  assets: AiAsset[],
  label: string,
  stateMap?: Record<string, string>,
): SubmitOutcome {
  const state = stateOf(payload, stateMap);
  const taskId = taskIdOf(payload);
  if (!assets.length && state === "failed") {
    throw new AiError(messageOf(payload, label) || `${label}创建任务失败`);
  }
  if (!taskId && !assets.length) {
    throw new AiError(messageOf(payload, label) || `${label}未返回任务 ID 或图片地址`, 502);
  }
  if (assets.length) {
    return { status: "succeeded", providerTaskId: "", progress: 100, assets, message: "生成完成" };
  }
  return {
    status: "running",
    providerTaskId: taskId,
    progress: 10,
    assets: [],
    message: messageOf(payload, label) || "任务已提交",
  };
}

export function pollOutcomeOf(
  payload: Record<string, unknown>,
  assets: AiAsset[],
  label: string,
  stateMap?: Record<string, string>,
): PollOutcome {
  const state = assets.length ? "succeeded" : stateOf(payload, stateMap);
  if (state === "succeeded" && !assets.length) {
    return {
      status: "failed",
      error: `${label}返回成功但未解析到结果地址，请核对接口响应`,
      errorKind: "invalid_response",
      retryable: true,
    };
  }
  if (state === "failed") {
    return {
      status: "failed",
      error: messageOf(payload, label) || `${label}生成失败`,
      errorKind: "upstream",
      retryable: false,
    };
  }
  if (state === "succeeded") {
    return { status: "succeeded", progress: 100, assets, message: "生成完成" };
  }
  return {
    status: "running",
    progress: 50,
    message: messageOf(payload, label) || "生成中",
  };
}

export function round16(value: number): number {
  return Math.max(256, Math.round(value / 16) * 16);
}

export function imageSize(
  channel: Channel,
  aspectRatio: string = DEFAULT_IMAGE_ASPECT_RATIO,
  resolution = "1k",
): string {
  const custom = asText(channel.params.size);
  if (custom) return custom;

  const ratio = parseAspectRatio(aspectRatio);
  const model = channel.model.toLowerCase();
  const isGpt = /gpt-image|dall-e|dalle/.test(model);
  if (isGpt) {
    if (!ratio) return "1024x1536";
    const parts = ASPECT_RATIO_SPECS[ratio];
    if (parts.width === parts.height) return "1024x1024";
    return parts.width > parts.height ? "1536x1024" : "1024x1536";
  }

  const base = /4k/.test(resolution) ? 2048 : /2k/.test(resolution) ? 1536 : 1024;
  const parts = ASPECT_RATIO_SPECS[ratio ?? DEFAULT_IMAGE_ASPECT_RATIO];
  const width = parts.width >= parts.height ? base : round16((base * parts.width) / parts.height);
  const height = parts.height >= parts.width ? base : round16((base * parts.height) / parts.width);
  const separator = channel.protocol === "openai-images" ? "x" : "*";
  return `${width}${separator}${height}`;
}

export function videoPixelSize(
  aspectRatio: string = DEFAULT_VIDEO_ASPECT_RATIO,
  resolution = "720p",
): string {
  const base = resolution.startsWith("480") ? 480 : resolution.startsWith("1080") ? 1080 : 720;
  const parts = ASPECT_RATIO_SPECS[parseAspectRatio(aspectRatio) ?? DEFAULT_VIDEO_ASPECT_RATIO];
  return parts.height > parts.width
    ? `${base}*${Math.round((base * parts.height) / parts.width)}`
    : `${Math.round((base * parts.width) / parts.height)}*${base}`;
}
