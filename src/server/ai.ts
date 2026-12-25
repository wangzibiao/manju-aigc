import { eq } from "drizzle-orm";

import {
  MEDIA_UNDERSTANDING_MAX_TRANSCRIPT_SEGMENTS,
  type TranscriptSegment,
  type TranscriptionResult,
} from "@/lib/media-understanding";
import { recordBillingUsage } from "@/server/billing-usage";
import { assertAiBudget, recordSceneCall, type SceneCallContext, type SceneUsage } from "@/server/ai-ledger";
import { db } from "@/server/db";
import { apiConfigs } from "@/server/db/schema";
import { resolveProviderApiKeys } from "@/server/provider-credentials";

export type { SceneCallContext, SceneUsage } from "@/server/ai-ledger";

const CHAT_TIMEOUT_MS = 90_000;
const LINK_TIMEOUT_MS = 30_000;
const ASR_POLL_INTERVAL_MS = 2_000;
const ASR_MAX_WAIT_MS = 180_000;

export type AiErrorKind =
  | "config"
  | "auth"
  | "rate_limit"
  | "network"
  | "upstream"
  | "timeout"
  | "invalid_response";

/** 后台「接口配置」里的一条启用配置。接口地址与模型 ID 均由后台填写。 */
export type SceneConfig = {
  id: number;
  name: string;
  provider: string;
  endpoint: string;
  apiKey: string;
  model: string;
  priority: number;
  extra: string;
  /** 渠道协议（dashscope / ark / openai-images / generic），空则按端点推断 */
  protocol?: string;
  /** 渠道参数映射，优先于旧的 extra 字符串 */
  params?: Record<string, unknown>;
};

export class AiError extends Error {
  status: number;
  kind?: AiErrorKind;
  /** 上游 429 返回的 Retry-After（毫秒），供队列退避使用 */
  retryAfterMs?: number;

  constructor(message: string, status = 400, kind?: AiErrorKind, retryAfterMs?: number) {
    super(message);
    this.name = "AiError";
    this.status = status;
    this.kind = kind;
    this.retryAfterMs = retryAfterMs;
  }
}

function retryAfterOf(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const at = Date.parse(value);
  if (Number.isFinite(at)) return Math.max(0, at - Date.now());
  return undefined;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 读取某个 scene 下所有启用且填了接口地址的配置，按 priority 升序。 */
export async function loadSceneConfigs(scene: string): Promise<SceneConfig[]> {
  const rows = await db.select().from(apiConfigs).where(eq(apiConfigs.status, 1));
  const matchingRows = rows.filter((row) => asText(asRecord(row.config).scene) === scene);
  const providerKeys = await resolveProviderApiKeys(matchingRows.map((row) => row.provider));
  return matchingRows
    .map((row) => ({
      id: row.id,
      name: row.name,
      provider: row.provider,
      endpoint: row.baseUrl.trim(),
      apiKey: providerKeys.get(row.provider) ?? row.apiKey.trim(),
      model: row.model.trim(),
      priority: Number(asRecord(row.config).priority ?? 0) || 0,
      extra: asText(asRecord(row.config).extra),
      protocol: asText(asRecord(row.config).protocol),
      params: asRecord(asRecord(row.config).params),
    }))
    .filter((config) => config.endpoint !== "")
    .sort((a, b) => a.priority - b.priority || a.id - b.id);
}

/**
 * 未配置时返回 null，调用方走本地占位逻辑；
 * 已配置但调用失败时抛错，不静默吞掉，避免用户以为解析成功。
 *
 * 传 context 时走能力网关台账：调用前校验预算，调用后写 model_calls 并累加 Run 成本。
 */
export async function optionalScene<T>(
  scene: string,
  run: (config: SceneConfig, report: (usage: SceneUsage) => void) => Promise<T>,
  context?: SceneCallContext,
): Promise<T | null> {
  const configs = await loadSceneConfigs(scene);
  if (!configs.length) return null;

  if (context) await assertAiBudget(context);

  let lastError: unknown = null;
  for (const config of configs) {
    const started = Date.now();
    const usage: SceneUsage = { at: new Date(started) };
    try {
      const result = await run(config, (patch) => Object.assign(usage, patch));
      recordBillingUsage(usage);
      if (context) {
        await recordSceneCall({
          context,
          scene,
          config,
          status: "succeeded",
          usage,
          latencyMs: Date.now() - started,
        });
      }
      return result;
    } catch (error) {
      lastError = error;
      if (context) {
        await recordSceneCall({
          context,
          scene,
          config,
          status: "failed",
          usage,
          latencyMs: Date.now() - started,
          error: error instanceof Error ? error.message : "接口调用失败",
        });
      }
    }
  }
  throw lastError instanceof Error ? lastError : new AiError("接口调用失败");
}

function providerMessage(payload: Record<string, unknown>): string {
  const error = asRecord(payload.error);
  return (
    asText(error.message) ||
    asText(payload.message) ||
    asText(asRecord(payload.output).message) ||
    asText(payload.msg)
  );
}

export async function requestJson(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  label: string,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : "网络异常";
    const timedOut = /abort|timeout/i.test(reason);
    throw new AiError(`${label}请求失败：${reason}`, timedOut ? 408 : 502, timedOut ? "timeout" : "network");
  }

  const raw = await response.text().catch(() => "");
  let payload: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(raw);
    payload = asRecord(parsed);
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const detail = payload ? providerMessage(payload) : raw.slice(0, 200);
    if (response.status === 401 || response.status === 403) {
      throw new AiError(`${label}鉴权失败，请检查后台填写的 API Key`, response.status, "auth");
    }
    if (response.status === 429) {
      throw new AiError(
        `${label}调用频率超限，请稍后重试`,
        response.status,
        "rate_limit",
        retryAfterOf(response.headers.get("retry-after")),
      );
    }
    throw new AiError(
      `${label}失败（HTTP ${response.status}）${detail ? `：${detail}` : ""}`,
      response.status,
      response.status >= 500 ? "upstream" : "config",
    );
  }
  if (!payload) {
    throw new AiError(`${label}返回了非 JSON 内容`, 502, "invalid_response");
  }
  return payload;
}

function chatEndpoint(endpoint: string): string {
  const base = endpoint.trim().replace(/\/+$/, "");
  if (!base) throw new AiError("后台未填写接口地址");
  if (/\/(?:chat\/)?completions$/i.test(base)) return base;
  return `${base}/chat/completions`;
}

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string | Array<Record<string, unknown>>;
};

export type TokenUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheHitTokens?: number;
  cacheMissTokens?: number;
};

function chatText(payload: Record<string, unknown>): string {
  const choices = Array.isArray(payload.choices) ? payload.choices : [];
  const message = asRecord(asRecord(choices[0]).message);
  const content = message.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => asText(asRecord(part).text))
      .filter(Boolean)
      .join("\n");
  }
  return asText(asRecord(payload.output).text);
}

export async function chatCompletion(
  config: SceneConfig,
  messages: ChatMessage[],
  options: {
    json?: boolean;
    temperature?: number;
    onUsage?: (usage: TokenUsage) => void;
  } = {},
): Promise<string> {
  if (!config.model) throw new AiError("后台未填写模型 ID");
  const url = chatEndpoint(config.endpoint);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

  const body: Record<string, unknown> = {
    model: config.model,
    messages,
    temperature: options.temperature ?? 0.4,
    stream: false,
  };

  const send = (json: boolean) =>
    requestJson(
      url,
      {
        method: "POST",
        headers,
        body: JSON.stringify(
          json ? { ...body, response_format: { type: "json_object" } } : body,
        ),
      },
      CHAT_TIMEOUT_MS,
      config.name || "文案模型",
    );

  let payload: Record<string, unknown>;
  try {
    payload = await send(Boolean(options.json));
  } catch (error) {
    if (options.json && error instanceof AiError && /HTTP 4\d\d/.test(error.message)) {
      payload = await send(false);
    } else {
      throw error;
    }
  }

  const content = chatText(payload);
  if (!content) throw new AiError(`${config.name || "模型"}未返回内容`);

  const usage = asRecord(payload.usage);
  const promptTokens = Number(usage.prompt_tokens ?? usage.input_tokens ?? 0) || 0;
  const outputTokens = Number(usage.completion_tokens ?? usage.output_tokens ?? 0) || 0;
  const promptDetails = asRecord(usage.prompt_tokens_details);
  const cacheHitTokens =
    Number(
      usage.prompt_cache_hit_tokens ?? usage.cached_tokens ?? promptDetails.cached_tokens ?? 0,
    ) || 0;
  const reportedMissTokens = Number(usage.prompt_cache_miss_tokens ?? 0) || 0;
  const inputTokens = promptTokens || cacheHitTokens + reportedMissTokens;
  if (inputTokens || outputTokens) {
    const tokenUsage: TokenUsage = { inputTokens, outputTokens };
    if (cacheHitTokens > 0 || reportedMissTokens > 0) {
      tokenUsage.cacheHitTokens = Math.max(0, cacheHitTokens);
      tokenUsage.cacheMissTokens =
        reportedMissTokens > 0
          ? Math.max(0, reportedMissTokens)
          : Math.max(0, inputTokens - Math.max(0, cacheHitTokens));
    }
    options.onUsage?.(tokenUsage);
  }
  return content;
}

export function stripCodeFence(raw: string): string {
  const match = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return (match ? match[1] : raw).trim();
}

export function parseJsonLoose(raw: string): unknown {
  const text = stripCodeFence(raw);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

/* -------------------------------- link parse ------------------------------ */

export type ParsedLink = {
  type: string;
  title: string;
  desc: string;
  author: string;
  cover: string;
  url: string;
  quality: string;
  duration: number;
  images: string[];
};

/** ifphp 聚合解析：HTTP 200 不代表成功，必须判断 code === 200。 */
export async function parseShareLink(config: SceneConfig, shareUrl: string): Promise<ParsedLink> {
  const target = (() => {
    try {
      return new URL(config.endpoint);
    } catch {
      throw new AiError("后台填写的链接解析地址无效");
    }
  })();
  target.searchParams.set("url", shareUrl);

  const headers: Record<string, string> = { Accept: "application/json" };
  if (config.apiKey) headers["X-API-Key"] = config.apiKey;

  const payload = await requestJson(
    target.toString(),
    { method: "GET", headers },
    LINK_TIMEOUT_MS,
    config.name || "链接解析",
  );

  const code = Number(payload.code);
  const list = Array.isArray(payload.data) ? payload.data : [];
  if (code !== 200 || !list.length) {
    throw new AiError(
      `链接解析未返回素材${providerMessage(payload) ? `：${providerMessage(payload)}` : ""}`,
    );
  }

  const item = asRecord(list[0]);
  const images = (Array.isArray(item.images) ? item.images : [])
    .map((value) => (typeof value === "string" ? value.trim() : ""))
    .filter(Boolean);
  const mediaUrl = asText(item.url) || asText(item.video_backup) || images[0] || asText(item.cover);

  return {
    type: asText(item.type) || "video",
    title: asText(item.title) || asText(item.desc),
    desc: asText(item.desc),
    author: asText(item.author),
    cover: asText(item.cover),
    url: mediaUrl,
    quality: asText(item.quality),
    duration: Number(item.duration) || 0,
    images,
  };
}

/* ----------------------------------- ASR ---------------------------------- */

function taskEndpoint(endpoint: string, taskId: string): string {
  try {
    return new URL(`/api/v1/tasks/${encodeURIComponent(taskId)}`, endpoint).toString();
  } catch {
    throw new AiError("后台填写的转写地址无效");
  }
}

const ASR_DOWNLOAD_TIMEOUT_MS = 120_000;
const ASR_UPLOAD_TIMEOUT_MS = 120_000;
const ASR_UPLOAD_MAX_BYTES = 300 * 1024 * 1024;

function apiRoot(endpoint: string): string {
  const url = new URL(endpoint);
  const marker = url.pathname.indexOf("/api/v1");
  url.pathname = marker >= 0 ? url.pathname.slice(0, marker + "/api/v1".length) : "/api/v1";
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/+$/, "");
}

function safeFileName(fileUrl: string): string {
  const path = (() => {
    try {
      return new URL(fileUrl).pathname;
    } catch {
      return fileUrl;
    }
  })();
  const base = path.split("/").filter(Boolean).pop() || "audio";
  const dot = base.lastIndexOf(".");
  const stem = base
    .slice(0, dot > 0 ? dot : undefined)
    .replace(/[^a-z0-9_-]/gi, "")
    .slice(0, 40) || "audio";
  const ext = dot > 0 ? base.slice(dot + 1).replace(/[^a-z0-9]/gi, "").slice(0, 8).toLowerCase() : "";
  return ext ? `${stem}.${ext}` : stem;
}

function friendlyAsrError(raw: string): string {
  if (/FILE_DOWNLOAD_FAILED|InvalidFile\.DownloadFailed/i.test(raw)) {
    return "音频文件无法被转写服务下载，请重新上传音频或改用可公网访问的链接";
  }
  return raw;
}

/**
 * 百炼只能读取公网 URL 或同一账号下的 oss:// 临时地址。
 * tmpfile 等外链常被判定下载失败，所以先由服务端取回文件再转存到百炼临时空间。
 */
async function stageAsrSource(config: SceneConfig, fileUrl: string): Promise<string> {
  if (/^oss:\/\//i.test(fileUrl)) return fileUrl;
  if (!/^https?:\/\//i.test(fileUrl)) {
    throw new AiError("音频地址必须是 http(s) 链接或 oss:// 临时地址");
  }

  let source: Response;
  try {
    source = await fetch(fileUrl, { signal: AbortSignal.timeout(ASR_DOWNLOAD_TIMEOUT_MS) });
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : "网络异常";
    throw new AiError(`音频文件下载失败：${reason}`);
  }
  if (!source.ok) throw new AiError(`音频文件下载失败（HTTP ${source.status}）`);

  const declared = Number(source.headers.get("content-length") ?? 0);
  if (declared > ASR_UPLOAD_MAX_BYTES) throw new AiError("音频文件超过 300MB，请压缩后再试");
  const buffer = Buffer.from(await source.arrayBuffer());
  if (buffer.byteLength > ASR_UPLOAD_MAX_BYTES) throw new AiError("音频文件超过 300MB，请压缩后再试");

  const authHeaders: Record<string, string> = {};
  if (config.apiKey) authHeaders.Authorization = `Bearer ${config.apiKey}`;
  const policyUrl = `${apiRoot(config.endpoint)}/uploads?action=getPolicy&model=${encodeURIComponent(
    config.model,
  )}`;
  const policyPayload = await requestJson(
    policyUrl,
    { headers: authHeaders },
    LINK_TIMEOUT_MS,
    "转写临时存储",
  );
  const policy = asRecord(policyPayload.data);
  const uploadHost = asText(policy.upload_host);
  const ossKeyId = asText(policy.oss_access_key_id);
  const signature = asText(policy.signature);
  const policyToken = asText(policy.policy);
  const uploadDir = asText(policy.upload_dir);
  if (!uploadHost || !ossKeyId || !signature || !policyToken || !uploadDir) {
    throw new AiError("转写临时存储授权失败：返回字段不完整");
  }

  const fileName = safeFileName(fileUrl);
  const key = `${uploadDir.replace(/\/+$/, "")}/${fileName}`;
  const form = new FormData();
  form.append("OSSAccessKeyId", ossKeyId);
  form.append("Signature", signature);
  form.append("policy", policyToken);
  form.append("x-oss-object-acl", asText(policy.x_oss_object_acl) || "private");
  form.append("x-oss-forbid-overwrite", asText(policy.x_oss_forbid_overwrite) || "true");
  form.append("key", key);
  form.append("success_action_status", "200");
  form.append(
    "file",
    new Blob([buffer], { type: source.headers.get("content-type") || "application/octet-stream" }),
    fileName,
  );

  let upload: Response;
  try {
    upload = await fetch(uploadHost, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(ASR_UPLOAD_TIMEOUT_MS),
    });
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : "网络异常";
    throw new AiError(`音频上传到转写服务失败：${reason}`);
  }
  if (!upload.ok) throw new AiError(`音频上传到转写服务失败（HTTP ${upload.status}）`);
  return `oss://${key}`;
}

function subtaskFailure(output: Record<string, unknown>): string {
  const results = Array.isArray(output.results) ? output.results : [];
  for (const result of results) {
    const record = asRecord(result);
    if (asText(record.subtask_status).toUpperCase() !== "FAILED") continue;
    const code = asText(record.code);
    const message = asText(record.message);
    return friendlyAsrError([code, message].filter(Boolean).join(" ") || "文件处理失败");
  }
  return "";
}

function asNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function firstNumber(record: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = asNumber(record[key]);
    if (value !== null) return value;
  }
  return null;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function segmentFromRecord(value: unknown): TranscriptSegment | null {
  const record = asRecord(value);
  const text = asText(record.text) || asText(record.sentence) || asText(record.content);
  if (!text) return null;

  const beginMs = firstNumber(record, ["begin_time", "beginTime", "start_time", "startTime", "start_ms"]);
  const endMs = firstNumber(record, ["end_time", "endTime", "stop_time", "stopTime", "end_ms"]);
  const beginSec = firstNumber(record, ["start"]);
  const endSec = firstNumber(record, ["end"]);

  const start = beginMs !== null ? beginMs / 1000 : beginSec;
  const end = endMs !== null ? endMs / 1000 : endSec;
  if (start === null || end === null || start < 0 || end < start) return null;

  return { start_sec: round3(start), end_sec: round3(end), text };
}

function segmentsFromContainer(value: unknown): TranscriptSegment[] {
  const record = asRecord(value);
  const candidates = [
    Array.isArray(record.sentences) ? record.sentences : [],
    Array.isArray(record.segments) ? record.segments : [],
  ];
  const segments: TranscriptSegment[] = [];
  for (const list of candidates) {
    for (const item of list) {
      const segment = segmentFromRecord(item);
      if (segment) segments.push(segment);
    }
  }
  return segments;
}

function segmentsFromPayload(payload: Record<string, unknown>): TranscriptSegment[] {
  const transcripts = Array.isArray(payload.transcripts) ? payload.transcripts : [];
  const segments: TranscriptSegment[] = [];
  for (const item of transcripts) segments.push(...segmentsFromContainer(item));
  if (!segments.length) segments.push(...segmentsFromContainer(payload));

  const seen = new Set<string>();
  return segments
    .sort((a, b) => a.start_sec - b.start_sec || a.end_sec - b.end_sec)
    .filter((segment) => {
      const key = `${segment.start_sec}|${segment.end_sec}|${segment.text}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MEDIA_UNDERSTANDING_MAX_TRANSCRIPT_SEGMENTS);
}

function transcriptionFromPayload(payload: Record<string, unknown>): TranscriptionResult {
  const transcripts = Array.isArray(payload.transcripts) ? payload.transcripts : [];
  const segments = segmentsFromPayload(payload);
  const chunks = transcripts
    .map((item) => asText(asRecord(item).text))
    .filter(Boolean);
  const text =
    chunks.join("\n").trim() ||
    asText(payload.text) ||
    segments.map((segment) => segment.text).join("\n").trim();
  return { text, segments, timestamped: segments.length > 0 };
}

async function fetchTranscriptionPayload(url: string): Promise<TranscriptionResult> {
  if (!url) return { text: "", segments: [], timestamped: false };
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(LINK_TIMEOUT_MS) });
  } catch {
    return { text: "", segments: [], timestamped: false };
  }
  if (!response.ok) return { text: "", segments: [], timestamped: false };
  const payload = asRecord(await response.json().catch(() => null));
  return transcriptionFromPayload(payload);
}

function mergeTranscriptionParts(parts: TranscriptionResult[]): TranscriptionResult {
  const chunks: string[] = [];
  const segments: TranscriptSegment[] = [];
  for (const part of parts) {
    if (part.text) chunks.push(part.text);
    segments.push(...part.segments);
  }
  const seen = new Set<string>();
  const unique = segments
    .sort((a, b) => a.start_sec - b.start_sec || a.end_sec - b.end_sec)
    .filter((segment) => {
      const key = `${segment.start_sec}|${segment.end_sec}|${segment.text}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MEDIA_UNDERSTANDING_MAX_TRANSCRIPT_SEGMENTS);
  return {
    text: chunks.join("\n").trim(),
    segments: unique,
    timestamped: unique.length > 0,
  };
}

async function extractTranscriptionResult(output: Record<string, unknown>): Promise<TranscriptionResult> {
  const direct = asText(output.text) || asText(asRecord(output.result).text);
  const parts: TranscriptionResult[] = [];

  const directSegments = segmentsFromPayload(output);
  if (direct || directSegments.length) {
    parts.push({
      text: direct || directSegments.map((segment) => segment.text).join("\n"),
      segments: directSegments,
      timestamped: directSegments.length > 0,
    });
    return mergeTranscriptionParts(parts);
  }

  const results = Array.isArray(output.results) ? output.results : [];
  for (const result of results) {
    const record = asRecord(result);
    const inline = asText(record.transcription) || asText(record.text);
    if (inline) {
      parts.push({ text: inline, segments: [], timestamped: false });
      continue;
    }
    const link = asText(record.transcription_url);
    if (link) {
      const remote = await fetchTranscriptionPayload(link);
      if (remote.text || remote.segments.length) parts.push(remote);
    }
  }

  return mergeTranscriptionParts(parts);
}

/** 百炼录音文件识别：创建任务 + 轮询；返回纯文本。 */
export async function transcribeAudio(config: SceneConfig, fileUrl: string): Promise<string> {
  return (await transcribeAudioDetailed(config, fileUrl)).text;
}

/** 百炼录音文件识别：返回纯文本与句子级时间戳。 */
export async function transcribeAudioDetailed(
  config: SceneConfig,
  fileUrl: string,
): Promise<TranscriptionResult> {
  if (!config.model) throw new AiError("后台未填写转写模型 ID");
  const sourceUrl = await stageAsrSource(config, fileUrl);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-DashScope-Async": "enable",
  };
  if (/^oss:\/\//i.test(sourceUrl)) headers["X-DashScope-OssResourceResolve"] = "enable";
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

  const created = await requestJson(
    config.endpoint,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: config.model,
        input: { file_urls: [sourceUrl] },
        parameters: { language_hints: ["zh"] },
      }),
    },
    CHAT_TIMEOUT_MS,
    config.name || "音频转写",
  );

  const taskId = asText(asRecord(created.output).task_id);
  if (!taskId) throw new AiError("转写任务创建失败：未返回 task_id");

  const queryHeaders: Record<string, string> = {};
  if (config.apiKey) queryHeaders.Authorization = `Bearer ${config.apiKey}`;
  const queryUrl = taskEndpoint(config.endpoint, taskId);
  const deadline = Date.now() + ASR_MAX_WAIT_MS;

  while (Date.now() < deadline) {
    await sleep(ASR_POLL_INTERVAL_MS);
    let task: Record<string, unknown>;
    try {
      task = await requestJson(
        queryUrl,
        { method: "POST", headers: queryHeaders },
        LINK_TIMEOUT_MS,
        "转写查询",
      );
    } catch (error) {
      if (error instanceof AiError && /HTTP 40[045]/.test(error.message)) {
        task = await requestJson(queryUrl, { headers: queryHeaders }, LINK_TIMEOUT_MS, "转写查询");
      } else {
        throw error;
      }
    }
    const output = asRecord(task.output);
    const status = asText(output.task_status).toUpperCase();

    if (status === "FAILED" || status === "CANCELED") {
      const raw = asText(output.message) || subtaskFailure(output);
      throw new AiError(`音频转写失败${raw ? `：${friendlyAsrError(raw)}` : ""}`);
    }
    if (status === "SUCCEEDED") {
      const failure = subtaskFailure(output);
      if (failure) throw new AiError(`音频转写失败：${failure}`);
      const result = await extractTranscriptionResult(output);
      if (!result.text && !result.segments.length) {
        throw new AiError("音频转写完成但未解析到文字");
      }
      return result;
    }
  }

  throw new AiError("音频转写超时，请稍后重试");
}

/* --------------------------------- vision --------------------------------- */

const VISION_INSTRUCTION =
  "请分析这张图片，并只输出 JSON，字段使用中文：主体、场景、构图、镜头、光线、色彩、材质、风格、画质参数、可复用提示词。不要输出 Markdown。";

const FRAME_UNDERSTANDING_INSTRUCTION =
  "请理解这一帧短视频画面并抽取画面文字。只输出 JSON，不要输出 Markdown。字段：visual（一句话描述画面主体、动作与场景）、shot_size（特写/近景/中景/全景/远景）、scene（场景）、emotion（人物情绪）、product（出现的商品，没有则空字符串）、text_overlay（画面中可清晰读到的文字数组，没有则 []）、text_blocks（数组，每项含 text 与 position，没有则 []）、ocr_confidence（0 到 1 的数字，没有文字时为 0）。不要编造画面中不存在的信息。";

async function analyzeImageWithInstruction(
  config: SceneConfig,
  imageUrl: string,
  instruction: string,
  onUsage?: (usage: TokenUsage) => void,
): Promise<{ raw: string; data: Record<string, unknown> | null }> {
  const raw = await chatCompletion(
    config,
    [
      { role: "system", content: "你是视觉理解助手，只输出 JSON。" },
      {
        role: "user",
        content: [
          { type: "text", text: instruction },
          { type: "image_url", image_url: { url: imageUrl } },
        ],
      },
    ],
    { json: true, temperature: 0.2, onUsage },
  );

  const parsed = parseJsonLoose(raw);
  return {
    raw,
    data: parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null,
  };
}

export async function analyzeImageWithVision(
  config: SceneConfig,
  imageUrl: string,
  onUsage?: (usage: TokenUsage) => void,
): Promise<{ raw: string; data: Record<string, unknown> | null }> {
  return analyzeImageWithInstruction(config, imageUrl, VISION_INSTRUCTION, onUsage);
}

/** 逐镜画面理解：一次调用同时返回画面描述与画面文字（OCR）结果。 */
export async function analyzeVideoFrame(
  config: SceneConfig,
  imageUrl: string,
  onUsage?: (usage: TokenUsage) => void,
): Promise<{ raw: string; data: Record<string, unknown> | null }> {
  return analyzeImageWithInstruction(config, imageUrl, FRAME_UNDERSTANDING_INSTRUCTION, onUsage);
}

/* ------------------------------- copywriting ------------------------------ */

const COPY_SCHEMA =
  '输出 JSON 字段：title（标题）、summary（一句话概述）、selling_points（卖点数组）、sections（分镜数组，每项含画面与口播）、camera（镜头语言）、style（风格建议）、risks（风险提示数组）、prompt（可直接复用的生成提示词）、negative_prompt（负向提示词）。';

export async function generateReverseCopy(
  config: SceneConfig,
  input: {
    operationLabel: string;
    guide: string;
    source: string;
    mediaType: string;
    mediaSummary?: string;
    transcript?: string;
    schema?: string;
  },
  onUsage?: (usage: TokenUsage) => void,
): Promise<{ raw: string; data: Record<string, unknown> | null }> {
  const parts = [
    `任务类型：${input.operationLabel}`,
    `分析要求：${input.guide}`,
    `素材类型：${input.mediaType}`,
    `素材来源：${input.source}`,
  ];
  if (input.mediaSummary) parts.push(`素材解析：${input.mediaSummary}`);
  if (input.transcript) {
    parts.push(`音频转写全文：\n${input.transcript.slice(0, 12_000)}`);
  }
  parts.push(input.schema || COPY_SCHEMA);

  const raw = await chatCompletion(
    config,
    [
      {
        role: "system",
        content: "你是资深短视频内容策划，只输出 JSON，不要输出 Markdown 代码块或解释。",
      },
      { role: "user", content: parts.join("\n") },
    ],
    { json: true, temperature: 0.5, onUsage },
  );

  const parsed = parseJsonLoose(raw);
  return {
    raw,
    data: parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null,
  };
}
