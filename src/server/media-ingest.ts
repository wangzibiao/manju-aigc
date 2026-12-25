import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import sharp from "sharp";

import {
  MEDIA_INGEST_MAX_BYTES,
  mediaKindOf,
  mediaKindFromName,
  type MediaIngestResult,
  type MediaKind,
  type MediaProbe,
} from "@/lib/media-ingest";
import { absoluteMediaUrl, EXT_BY_MIME, MIME_BY_EXT, uploadToStorage } from "@/server/storage";

const FFPROBE_TIMEOUT_MS = 15_000;
const DOWNLOAD_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 3;

type IngestOptions = {
  userId?: number | null;
  folder?: string;
  /** 仅测试使用：允许访问本机地址，业务入口不得传入。 */
  allowPrivateHost?: boolean;
  timeoutMs?: number;
};

type DownloadedMedia = {
  buffer: Uint8Array;
  mime: string;
  fileName: string;
  finalUrl: string;
};

function ingestError(message: string, status = 400): Error {
  return Object.assign(new Error(message), { status });
}

function errorCode(cause: unknown): string {
  return cause && typeof cause === "object" && "code" in cause
    ? String((cause as { code?: unknown }).code ?? "")
    : "";
}

function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

function cleanMime(value: string | null | undefined): string {
  return (value ?? "").split(";")[0].trim().toLowerCase();
}

function defaultMimeForKind(kind: MediaKind): string {
  if (kind === "video") return "video/mp4";
  if (kind === "audio") return "audio/mpeg";
  if (kind === "image") return "image/jpeg";
  return "";
}

function resolveMime(headerMime: string, fileName: string, kind: MediaKind): string {
  const clean = cleanMime(headerMime);
  if (clean && EXT_BY_MIME[clean]) return clean;
  const ext = path.extname(fileName).slice(1).toLowerCase();
  if (ext && MIME_BY_EXT[ext]) return MIME_BY_EXT[ext];
  return defaultMimeForKind(kind);
}

function ensureExtension(fileName: string, mime: string): string {
  const ext = path.extname(fileName);
  if (ext) return fileName;
  const mapped = EXT_BY_MIME[cleanMime(mime)];
  return mapped ? `${fileName}.${mapped}` : fileName;
}

function safeFileName(raw: string, fallback: string): string {
  const base = decodeURIComponent(raw.split(/[?#]/)[0])
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
  return base || fallback;
}

function fileNameFromUrl(rawUrl: string): string {
  try {
    const pathname = new URL(rawUrl).pathname;
    return safeFileName(pathname.split("/").pop() ?? "", "");
  } catch {
    return "";
  }
}

function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (host === "0.0.0.0" || host === "::" || host === "::1") return true;
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return true;
  if (/^169\.254\./.test(host)) return true;
  const private172 = /^172\.(\d+)\./.exec(host);
  if (private172 && Number(private172[1]) >= 16 && Number(private172[1]) <= 31) return true;
  if (/^f[cd][0-9a-f]{2}:/.test(host) || /^fe80:/.test(host)) return true;
  return false;
}

function assertAllowedUrl(raw: string, allowPrivateHost: boolean): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw ingestError("请输入有效的 http(s) 链接");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw ingestError("仅支持 http/https 链接");
  }
  if (!allowPrivateHost && isBlockedHost(url.hostname)) {
    throw ingestError("链接指向内网地址，已拒绝下载");
  }
  return url;
}

async function readBodyWithLimit(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw ingestError(`文件超过 ${Math.round(maxBytes / 1024 / 1024)}MB，未下载`);
  }
  const body = response.body;
  if (!body) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) {
      throw ingestError(`文件超过 ${Math.round(maxBytes / 1024 / 1024)}MB，未下载`);
    }
    return buffer;
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw ingestError(`文件超过 ${Math.round(maxBytes / 1024 / 1024)}MB，未下载`);
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

async function downloadRemoteMedia(
  rawUrl: string,
  options: IngestOptions,
): Promise<DownloadedMedia> {
  const maxBytes = MEDIA_INGEST_MAX_BYTES;
  const allowPrivateHost = options.allowPrivateHost ?? false;
  const timeoutMs = options.timeoutMs ?? DOWNLOAD_TIMEOUT_MS;

  let current = assertAllowedUrl(rawUrl, allowPrivateHost);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    let response: Response;
    try {
      response = await fetch(current, {
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          "User-Agent": "manju-clone-media-ingest/1.0",
          Accept: "video/*,audio/*,image/*,*/*;q=0.8",
        },
      });
    } catch (cause) {
      throw ingestError(`下载失败：${errorMessage(cause, "网络请求超时或不可达")}`);
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      if (!location) throw ingestError("下载失败：重定向缺少目标地址");
      current = assertAllowedUrl(new URL(location, current).toString(), allowPrivateHost);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw ingestError(`下载失败：HTTP ${response.status}`);
    }

    const headerMime = cleanMime(response.headers.get("content-type"));
    const urlName = fileNameFromUrl(current.toString());
    const kind = mediaKindOf(headerMime, urlName);
    if (kind === "unknown") {
      await response.body?.cancel().catch(() => undefined);
      throw ingestError(`链接返回的不是图片/视频/音频（${headerMime || "未知类型"}）`);
    }
    const buffer = await readBodyWithLimit(response, maxBytes);
    const mime = resolveMime(headerMime, urlName, kind);
    const fileName = ensureExtension(
      urlName || `remote-${Date.now().toString(36)}`,
      mime,
    );
    return { buffer, mime, fileName, finalUrl: current.toString() };
  }

  throw ingestError("下载失败：重定向次数过多");
}

function probeFailure(status: MediaProbe["status"], note: string): MediaProbe {
  return { status, note };
}

async function probeImage(buffer: Uint8Array): Promise<MediaProbe> {
  try {
    const meta = await sharp(buffer).metadata();
    if (!meta.width || !meta.height) {
      return probeFailure("failed", "图片尺寸读取失败");
    }
    return {
      status: "ok",
      width: meta.width,
      height: meta.height,
      has_audio: false,
      container: meta.format,
    };
  } catch (cause) {
    return probeFailure("failed", `图片解码失败：${errorMessage(cause, "未知错误")}`);
  }
}

function runFfprobe(filePath: string): Promise<string> {
  const command = process.env.FFPROBE_PATH?.trim() || "ffprobe";
  return new Promise((resolve, reject) => {
    execFile(
      command,
      [
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        filePath,
      ],
      { timeout: FFPROBE_TIMEOUT_MS, maxBuffer: 2 * 1024 * 1024, windowsHide: true },
      (error, stdout) => {
        if (error) {
          reject(Object.assign(error, { stderr: stdout }));
          return;
        }
        resolve(String(stdout ?? ""));
      },
    );
  });
}

async function probeAv(buffer: Uint8Array): Promise<MediaProbe> {
  let dir = "";
  try {
    dir = await mkdtemp(path.join(os.tmpdir(), "manju-media-probe-"));
    const filePath = path.join(dir, "probe.bin");
    await writeFile(filePath, buffer);
    const raw = await runFfprobe(filePath);
    const parsed = JSON.parse(raw) as {
      format?: { duration?: string; format_name?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        duration?: string;
        disposition?: { attached_pic?: number };
      }>;
    };
    const streams = parsed.streams ?? [];
    const video = streams.find(
      (stream) => stream.codec_type === "video" && stream.disposition?.attached_pic !== 1,
    );
    const audio = streams.find((stream) => stream.codec_type === "audio");
    const duration = Number(parsed.format?.duration ?? video?.duration ?? audio?.duration);
    return {
      status: "ok",
      duration_sec: Number.isFinite(duration) && duration > 0 ? duration : undefined,
      width: video?.width,
      height: video?.height,
      has_audio: Boolean(audio),
      video_codec: video?.codec_name,
      audio_codec: audio?.codec_name,
      container: parsed.format?.format_name,
    };
  } catch (cause) {
    if (errorCode(cause) === "ENOENT") {
      return probeFailure("missing", "未找到 ffprobe，已跳过媒体探测（可配置 FFPROBE_PATH）");
    }
    return probeFailure("failed", `媒体探测失败：${errorMessage(cause, "未知错误")}`);
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** 对已下载的媒体做探测；任何失败都返回状态，不抛错、不阻断入库。 */
export async function probeMediaBuffer(
  buffer: Uint8Array,
  mime: string,
  fileName = "",
): Promise<MediaProbe> {
  const kind = mediaKindOf(mime, fileName);
  if (kind === "image") return probeImage(buffer);
  if (kind === "video" || kind === "audio") return probeAv(buffer);
  return probeFailure("skipped", "未知媒体类型，未执行探测");
}

function baseResult(input: {
  sourceType: "upload" | "url";
  stored: boolean;
  url: string;
  providerUrl: string;
  key?: string;
  fileName: string;
  mime: string;
  size: number;
  mediaType: MediaKind;
  probe: MediaProbe;
  note?: string;
}): MediaIngestResult {
  return {
    source_type: input.sourceType,
    stored: input.stored,
    url: input.url,
    provider_url: input.providerUrl,
    key: input.key,
    file_name: input.fileName,
    mime: input.mime,
    size: input.size,
    media_type: input.mediaType,
    probe: input.probe,
    ingest_note: input.note,
    ingested_at: new Date().toISOString(),
  };
}

/** 上传文件入口：统一转存 + 探测。 */
export async function ingestUploadedMedia(
  file: File,
  options: IngestOptions = {},
): Promise<MediaIngestResult> {
  if (!(file instanceof File) || file.size === 0) {
    throw ingestError("请选择要上传的图片、视频或音频文件");
  }
  if (file.size > MEDIA_INGEST_MAX_BYTES) {
    throw ingestError(`文件超过 ${Math.round(MEDIA_INGEST_MAX_BYTES / 1024 / 1024)}MB，请压缩后重试`);
  }
  const kind = mediaKindOf(file.type, file.name);
  if (kind === "unknown") {
    throw ingestError("仅支持图片、视频或音频文件");
  }
  const buffer = new Uint8Array(await file.arrayBuffer());
  const mime = resolveMime(file.type, file.name, kind);
  const fileName = ensureExtension(file.name || `upload-${Date.now().toString(36)}`, mime);
  const stored = await uploadToStorage(new File([buffer], fileName, { type: mime }), {
    folder: cleanFolder(options.folder ?? "media-ingest"),
    userId: options.userId ?? null,
    kind: "original",
    maxBytes: MEDIA_INGEST_MAX_BYTES,
  });
  const probe = await probeMediaBuffer(buffer, mime, fileName);
  return baseResult({
    sourceType: "upload",
    stored: true,
    url: stored.url,
    providerUrl: await absoluteMediaUrl(stored.url),
    key: stored.key,
    fileName,
    mime,
    size: stored.size,
    mediaType: kind,
    probe,
  });
}

/** 链接入口：先下载转存，再探测；下载或转存失败回退原链接并标记，不阻断后续解析。 */
export async function ingestMediaUrl(
  rawUrl: string,
  options: IngestOptions = {},
): Promise<MediaIngestResult> {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw ingestError("请输入有效的 http(s) 链接");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw ingestError("仅支持 http/https 链接");
  }
  // 地址安全校验在下载失败回退之前执行，避免把内网链接继续交给下游解析。
  assertAllowedUrl(trimmed, options.allowPrivateHost ?? false);

  let downloaded: DownloadedMedia;
  try {
    downloaded = await downloadRemoteMedia(trimmed, options);
  } catch (cause) {
    const note = errorMessage(cause, "下载失败");
    const urlName = fileNameFromUrl(trimmed);
    return baseResult({
      sourceType: "url",
      stored: false,
      url: trimmed,
      providerUrl: trimmed,
      fileName: urlName || "remote",
      mime: "",
      size: 0,
      mediaType: mediaKindFromName(urlName),
      probe: probeFailure("skipped", note),
      note,
    });
  }

  const kind = mediaKindOf(downloaded.mime, downloaded.fileName);
  const probe = await probeMediaBuffer(downloaded.buffer, downloaded.mime, downloaded.fileName);
  const fileBytes = new Uint8Array(downloaded.buffer.length);
  fileBytes.set(downloaded.buffer);
  try {
    const stored = await uploadToStorage(
      new File([fileBytes], downloaded.fileName, { type: downloaded.mime }),
      {
        folder: cleanFolder(options.folder ?? "media-ingest"),
        userId: options.userId ?? null,
        kind: "original",
        maxBytes: MEDIA_INGEST_MAX_BYTES,
      },
    );
    return baseResult({
      sourceType: "url",
      stored: true,
      url: stored.url,
      providerUrl: await absoluteMediaUrl(stored.url),
      key: stored.key,
      fileName: downloaded.fileName,
      mime: downloaded.mime,
      size: stored.size,
      mediaType: kind,
      probe,
    });
  } catch (cause) {
    const note = `转存失败：${errorMessage(cause, "未知错误")}`;
    return baseResult({
      sourceType: "url",
      stored: false,
      url: trimmed,
      providerUrl: trimmed,
      fileName: downloaded.fileName,
      mime: downloaded.mime,
      size: downloaded.buffer.byteLength,
      mediaType: kind,
      probe,
      note,
    });
  }
}

function cleanFolder(folder: string): string {
  const segments = folder
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => /^[a-zA-Z0-9_-]+$/.test(segment));
  return segments.join("/") || "media-ingest";
}
