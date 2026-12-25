import { execFile } from "node:child_process";
import { unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

import { loadSceneConfigs, type SceneConfig } from "@/server/ai";
import { uploadToStorage } from "@/server/storage";
import type { TtsProviderOption } from "@/lib/viral-clone-audio";

const TTS_SCENE = "tts_generate";
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 90_000;

export class TtsError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 502 = 400,
  ) {
    super(message);
    this.name = "TtsError";
  }
}

export type TtsConfig = {
  config: SceneConfig;
  voice: string;
  voices: string[];
  speed: number;
};

export type TtsSpeech = {
  buffer: Uint8Array;
  mime: string;
  voice: string;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asNumber(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseJson(value: string): Record<string, unknown> {
  if (!value) return {};
  try {
    return asRecord(JSON.parse(value));
  } catch {
    return {};
  }
}

function paramOf(config: SceneConfig, key: string): unknown {
  const params = config.params ?? {};
  if (params[key] !== undefined) return params[key];
  return parseJson(config.extra)[key];
}

function voiceList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(asText).filter(Boolean).slice(0, 20);
  }
  return asText(value)
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 20);
}

function speedOf(config: SceneConfig): number {
  const parsed = asNumber(paramOf(config, "speed"), 1);
  return Math.min(2, Math.max(0.5, parsed));
}

type TtsEngine = "openai" | "qwen" | "cosyvoice";

function engineOf(config: SceneConfig): TtsEngine {
  const provider = config.provider.trim().toLowerCase();
  const model = config.model.trim().toLowerCase();
  const endpoint = config.endpoint.trim().toLowerCase();
  if (
    provider === "aliyun_cosyvoice" ||
    /^wss?:\/\//.test(endpoint) ||
    /^cosyvoice/i.test(model)
  ) {
    return "cosyvoice";
  }
  if (
    provider === "aliyun_qwen_tts" ||
    /services\/audio\/tts\/speechsynthesizer/.test(endpoint) ||
    /^qwen-audio.*tts/i.test(model)
  ) {
    return "qwen";
  }
  return "openai";
}

function defaultVoiceOf(engine: TtsEngine): string {
  if (engine === "qwen") return "Cherry";
  if (engine === "cosyvoice") return "longxiaochun_v2";
  return "alloy";
}

function describe(config: SceneConfig): TtsProviderOption {
  const voices = voiceList(paramOf(config, "voices") ?? paramOf(config, "voice_options"));
  return {
    id: config.id,
    provider: config.provider,
    name: config.name || config.provider,
    model: config.model,
    voice: asText(paramOf(config, "voice")) || voices[0] || defaultVoiceOf(engineOf(config)),
    voices,
    speed: speedOf(config),
  };
}

export async function listTtsProviders(): Promise<TtsProviderOption[]> {
  const configs = await loadSceneConfigs(TTS_SCENE);
  return configs.filter((config) => config.endpoint && config.model).map(describe);
}

export async function findTtsConfig(provider: string): Promise<TtsConfig> {
  const target = provider.trim();
  if (!target) throw new TtsError("请选择语音合成服务商", 400);
  const configs = await loadSceneConfigs(TTS_SCENE);
  const matched =
    configs.find((config) => config.provider === target) ??
    configs.find((config) => String(config.id) === target);
  if (!matched) throw new TtsError("所选语音合成服务商未配置或已停用，请刷新后重新选择", 409);
  if (!matched.endpoint) throw new TtsError("语音合成接口地址未配置", 409);
  if (!matched.model) throw new TtsError("语音合成模型 ID 未配置", 409);
  const info = describe(matched);
  return { config: matched, voice: info.voice, voices: info.voices, speed: info.speed };
}

function resolveVoice(input: TtsConfig, requested: string): string {
  const target = requested.trim();
  if (!target) return input.voice;
  if (input.voices.length && !input.voices.includes(target)) {
    throw new TtsError(`音色 ${target} 不在该服务商的可选列表中`, 400);
  }
  if (!input.voices.length && target.length > 64) {
    throw new TtsError("音色参数过长", 400);
  }
  return target;
}

function findAudioUrl(value: unknown, depth = 0): string {
  if (depth > 4 || value === null || value === undefined) return "";
  if (typeof value === "string") return /^https?:\/\//i.test(value) ? value : "";
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findAudioUrl(item, depth + 1);
      if (found) return found;
    }
    return "";
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["audio_url", "url", "audio", "output", "data", "result"]) {
      const found = findAudioUrl(record[key], depth + 1);
      if (found) return found;
    }
  }
  return "";
}

async function downloadAudio(url: string): Promise<{ buffer: Uint8Array; mime: string }> {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (cause) {
    throw new TtsError(
      `配音文件下载失败：${cause instanceof Error ? cause.message : "网络不可达"}`,
      502,
    );
  }
  if (!response.ok) throw new TtsError(`配音文件下载失败：HTTP ${response.status}`, 502);
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_AUDIO_BYTES) {
    throw new TtsError("配音文件超过 20MB，已拒绝", 502);
  }
  const buffer = new Uint8Array(await response.arrayBuffer());
  if (!buffer.byteLength) throw new TtsError("配音接口返回了空文件", 502);
  if (buffer.byteLength > MAX_AUDIO_BYTES) throw new TtsError("配音文件超过 20MB，已拒绝", 502);
  const mime = normalizeMime(response.headers.get("content-type") ?? "");
  return { buffer, mime };
}

function normalizeMime(raw: string): string {
  const mime = raw.split(";")[0]!.trim().toLowerCase();
  if (mime.startsWith("audio/")) return mime;
  if (mime === "application/octet-stream" || mime === "binary/octet-stream" || !mime) {
    return "audio/mpeg";
  }
  return mime;
}

function authHeaders(config: SceneConfig): Record<string, string> {
  const auth = asText(paramOf(config, "auth")) || "bearer";
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (!config.apiKey) return headers;
  if (auth === "x-api-key") {
    headers["x-api-key"] = config.apiKey;
    headers.authorization = `Bearer ${config.apiKey}`;
  } else if (auth !== "none") {
    headers.authorization = `Bearer ${config.apiKey}`;
  }
  return headers;
}

function extensionOf(mime: string): string {
  if (mime === "audio/mp4" || mime === "audio/m4a") return "m4a";
  if (mime === "audio/wav" || mime === "audio/x-wav") return "wav";
  if (mime === "audio/ogg") return "ogg";
  return "mp3";
}

function mimeForFormat(format: string): string {
  const key = format.trim().toLowerCase();
  if (key === "wav") return "audio/wav";
  if (key === "pcm") return "audio/pcm";
  if (key === "opus") return "audio/ogg";
  if (key === "aac") return "audio/aac";
  if (key === "flac") return "audio/flac";
  return "audio/mpeg";
}

async function assertOk(response: Response): Promise<void> {
  if (response.ok) return;
  const detail = (await response.text().catch(() => "")).slice(0, 300);
  const status = response.status === 401 || response.status === 403 ? 409 : 502;
  throw new TtsError(
    `配音接口返回 HTTP ${response.status}${detail ? `：${detail}` : ""}`,
    status,
  );
}

function checkAudioBuffer(buffer: Uint8Array): Uint8Array {
  if (!buffer.byteLength) throw new TtsError("配音接口返回了空文件", 502);
  if (buffer.byteLength > MAX_AUDIO_BYTES) throw new TtsError("配音文件超过 20MB，已拒绝", 502);
  return buffer;
}

/** 阿里百炼 Qwen-Audio TTS：非流式 HTTP，返回音频地址或 base64 音频数据。 */
async function synthesizeQwen(input: {
  config: SceneConfig;
  text: string;
  voice: string;
  speed: number;
  format: string;
}): Promise<TtsSpeech> {
  const { config, text, voice, speed, format } = input;
  const payloadInput: Record<string, unknown> = { text, voice, format };
  const sampleRate = Math.round(asNumber(paramOf(config, "sample_rate"), 0));
  if (sampleRate > 0) payloadInput.sample_rate = sampleRate;
  const rate = Math.min(2, Math.max(0.5, asNumber(paramOf(config, "rate"), speed)));
  if (Math.abs(rate - 1) > 0.001) payloadInput.rate = rate;
  const instruction = asText(paramOf(config, "instruction"));
  if (instruction) payloadInput.instruction = instruction;
  const languageHints = paramOf(config, "language_hints");
  if (languageHints !== undefined && languageHints !== "") {
    payloadInput.language_hints = languageHints;
  }

  let response: Response;
  try {
    response = await fetch(config.endpoint, {
      method: "POST",
      headers: { ...authHeaders(config), accept: "application/json" },
      body: JSON.stringify({ model: config.model, input: payloadInput }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (cause) {
    throw new TtsError(
      `配音接口请求失败：${cause instanceof Error ? cause.message : "网络不可达"}`,
      502,
    );
  }
  await assertOk(response);

  const mime = normalizeMime(response.headers.get("content-type") ?? "");
  if (mime.startsWith("audio/")) {
    return { buffer: checkAudioBuffer(new Uint8Array(await response.arrayBuffer())), mime, voice };
  }
  const payload = asRecord(await response.json().catch(() => null));
  const audio = asRecord(asRecord(payload.output).audio);
  const url = asText(audio.url) || findAudioUrl(payload);
  if (url) {
    const file = await downloadAudio(url);
    return { ...file, voice };
  }
  const base64 = asText(audio.data);
  if (base64) {
    const buffer = checkAudioBuffer(new Uint8Array(Buffer.from(base64, "base64")));
    return { buffer, mime: mimeForFormat(format), voice };
  }
  const detail =
    asText(payload.message) || asText(asRecord(payload.output).finish_reason) || "";
  throw new TtsError(
    `配音接口返回了 JSON，但没有找到音频数据${detail ? `：${detail}` : ""}`,
    502,
  );
}

type WebSocketCtor = new (
  url: string,
  init?: { headers?: Record<string, string> },
) => WebSocket;

function directBytes(data: unknown): Uint8Array | null {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return null;
}

/** 阿里百炼 CosyVoice：WebSocket 双向流式，run-task → continue-task → finish-task。 */
function synthesizeCosyVoice(input: {
  config: SceneConfig;
  text: string;
  voice: string;
  format: string;
}): Promise<TtsSpeech> {
  const { config, text, voice, format } = input;
  const Ctor = (globalThis as { WebSocket?: WebSocketCtor }).WebSocket;
  if (!Ctor) {
    return Promise.reject(new TtsError("当前运行环境不支持 WebSocket 配音", 502));
  }
  const headers: Record<string, string> = {};
  const auth = asText(paramOf(config, "auth")) || "bearer";
  if (config.apiKey && auth !== "none") headers.Authorization = `Bearer ${config.apiKey}`;
  const sampleRate = Math.round(asNumber(paramOf(config, "sample_rate"), 22050));
  const parameters: Record<string, unknown> = {
    voice,
    format,
    sample_rate: sampleRate > 0 ? sampleRate : 22050,
  };
  const rate = Math.min(2, Math.max(0.5, asNumber(paramOf(config, "rate"), 1)));
  if (Math.abs(rate - 1) > 0.001) parameters.rate = rate;
  const instruction = asText(paramOf(config, "instruction"));
  if (instruction) parameters.instruction = instruction;
  const taskId = randomUUID();

  return new Promise<TtsSpeech>((resolve, reject) => {
    let socket: WebSocket;
    try {
      socket = new Ctor(config.endpoint, { headers });
      socket.binaryType = "arraybuffer";
    } catch (cause) {
      reject(
        new TtsError(
          `配音接口连接失败：${cause instanceof Error ? cause.message : "WebSocket 初始化失败"}`,
          502,
        ),
      );
      return;
    }

    let settled = false;
    let started = false;
    const chunks: Uint8Array[] = [];
    let total = 0;

    const finish = (error?: TtsError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        // 关闭异常不影响结果
      }
      if (error) {
        reject(error);
        return;
      }
      if (!total) {
        reject(new TtsError("配音接口返回了空文件", 502));
        return;
      }
      const buffer = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        buffer.set(chunk, offset);
        offset += chunk.byteLength;
      }
      resolve({ buffer, mime: mimeForFormat(format), voice });
    };

    const timer = setTimeout(() => finish(new TtsError("配音接口请求超时", 502)), REQUEST_TIMEOUT_MS);

    const append = (bytes: Uint8Array) => {
      if (settled || !bytes.byteLength) return;
      total += bytes.byteLength;
      if (total > MAX_AUDIO_BYTES) {
        finish(new TtsError("配音文件超过 20MB，已拒绝", 502));
        return;
      }
      chunks.push(bytes);
    };

    const sendJson = (payload: unknown) => {
      try {
        socket.send(JSON.stringify(payload));
      } catch {
        finish(new TtsError("配音接口发送请求失败", 502));
      }
    };

    socket.onopen = () => {
      sendJson({
        header: { action: "run-task", task_id: taskId, streaming: "duplex" },
        payload: {
          task_group: "audio",
          task: "tts",
          function: "SpeechSynthesizer",
          model: config.model,
          parameters,
          input: { text: "" },
        },
      });
    };

    socket.onmessage = (event) => {
      const data: unknown = event.data;
      if (typeof data === "string") {
        let message: Record<string, unknown>;
        try {
          message = asRecord(JSON.parse(data));
        } catch {
          return;
        }
        const header = asRecord(message.header);
        const payload = asRecord(message.payload);
        const eventName = asText(header.event);
        if (eventName === "task-started") {
          if (started) return;
          started = true;
          sendJson({
            header: { action: "continue-task", task_id: taskId, streaming: "duplex" },
            payload: { input: { text } },
          });
          sendJson({
            header: { action: "finish-task", task_id: taskId, streaming: "duplex" },
            payload: { input: {} },
          });
          return;
        }
        if (eventName === "task-finished") {
          finish();
          return;
        }
        if (eventName === "task-failed" || eventName === "error") {
          const detail =
            asText(payload.message) ||
            asText(payload.error_message) ||
            asText(header.error_message) ||
            asText(payload.error) ||
            "语音合成失败";
          finish(new TtsError(`配音接口返回错误：${detail}`, 502));
        }
        return;
      }
      const bytes = directBytes(data);
      if (bytes) {
        append(bytes);
        return;
      }
      if (typeof Blob !== "undefined" && data instanceof Blob) {
        void data
          .arrayBuffer()
          .then((buffer) => append(new Uint8Array(buffer)))
          .catch(() => undefined);
      }
    };

    socket.onerror = () => {
      finish(new TtsError("配音接口连接失败：网络不可达或握手被拒绝", 502));
    };

    socket.onclose = (event) => {
      if (settled) return;
      if (total) {
        finish();
        return;
      }
      const detail = event.code && event.code !== 1006 ? `（代码 ${event.code}）` : "";
      finish(new TtsError(`配音接口连接已关闭${detail}，未返回音频`, 502));
    };
  });
}

/** 按渠道类型调用对应语音合成引擎：Qwen-Audio HTTP、CosyVoice WebSocket 或 OpenAI 兼容接口。 */
export async function synthesizeSpeech(input: {
  config: SceneConfig;
  text: string;
  voice?: string;
  speed?: number;
}): Promise<TtsSpeech> {
  const text = input.text.replace(/\s+/g, " ").trim();
  if (!text) throw new TtsError("口播文本为空", 400);
  const engine = engineOf(input.config);
  const tts: TtsConfig = {
    config: input.config,
    voice: asText(paramOf(input.config, "voice")) || defaultVoiceOf(engine),
    voices: voiceList(paramOf(input.config, "voices") ?? paramOf(input.config, "voice_options")),
    speed: speedOf(input.config),
  };
  const voice = resolveVoice(tts, input.voice ?? "");
  const speed = Math.min(2, Math.max(0.5, asNumber(input.speed, tts.speed)));
  const format =
    asText(paramOf(input.config, "format")) ||
    asText(paramOf(input.config, "response_format")) ||
    "mp3";
  if (engine === "qwen") {
    return synthesizeQwen({ config: input.config, text, voice, speed, format });
  }
  if (engine === "cosyvoice") {
    return synthesizeCosyVoice({ config: input.config, text, voice, format });
  }

  const textParam = asText(paramOf(input.config, "text_param")) || "input";
  const voiceParam = asText(paramOf(input.config, "voice_param")) || "voice";
  const formatParam = asText(paramOf(input.config, "format_param")) || "response_format";
  const speedParam = asText(paramOf(input.config, "speed_param")) || "speed";
  const body: Record<string, unknown> = {
    model: input.config.model,
    [textParam]: text,
    [voiceParam]: voice,
    [formatParam]: format,
    [speedParam]: speed,
  };

  let response: Response;
  try {
    response = await fetch(input.config.endpoint, {
      method: "POST",
      headers: authHeaders(input.config),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (cause) {
    throw new TtsError(
      `配音接口请求失败：${cause instanceof Error ? cause.message : "网络不可达"}`,
      502,
    );
  }
  await assertOk(response);

  const mime = normalizeMime(response.headers.get("content-type") ?? "");
  if (mime.includes("json")) {
    const payload = await response.json().catch(() => null);
    const url = findAudioUrl(payload);
    if (!url) throw new TtsError("配音接口返回了 JSON，但没有找到音频地址", 502);
    const audio = await downloadAudio(url);
    return { ...audio, voice };
  }
  if (!mime.startsWith("audio/")) {
    throw new TtsError(`配音接口返回了不支持的文件类型：${mime || "未知"}`, 502);
  }
  const buffer = checkAudioBuffer(new Uint8Array(await response.arrayBuffer()));
  return { buffer, mime, voice };
}

export async function storeSpeech(
  userId: number,
  buffer: Uint8Array,
  mime: string,
  shotIndex: number,
): Promise<string> {
  const extension = extensionOf(mime);
  const file = new File([new Uint8Array(buffer)], `voice-shot-${shotIndex}-${Date.now()}.${extension}`, {
    type: mime,
  });
  const stored = await uploadToStorage(file, {
    folder: "viral-clone/audio",
    userId,
    kind: "final",
    maxBytes: MAX_AUDIO_BYTES,
  });
  return stored.url;
}

/** 用 ffprobe 读取实际音频时长；未安装或失败返回 null，由调用方回退估算。 */
export async function probeAudioSeconds(buffer: Uint8Array, mime: string): Promise<number | null> {
  const file = path.join(os.tmpdir(), `manju-tts-${randomUUID()}.${extensionOf(mime)}`);
  try {
    await writeFile(file, buffer);
  } catch {
    return null;
  }
  try {
    const stdout = await new Promise<string>((resolve, reject) => {
      execFile(
        process.env.FFPROBE_PATH?.trim() || "ffprobe",
        ["-v", "error", "-show_entries", "format=duration", "-of", "json", file],
        { timeout: 15_000, windowsHide: true, encoding: "utf8" },
        (error, output) => {
          if (error) reject(error);
          else resolve(String(output ?? ""));
        },
      );
    });
    const parsed = asRecord(JSON.parse(stdout));
    const format = asRecord(parsed.format);
    const duration = Number(format.duration);
    return Number.isFinite(duration) && duration > 0 ? duration : null;
  } catch {
    return null;
  } finally {
    await unlink(file).catch(() => undefined);
  }
}
