export type MediaKind = "video" | "audio" | "image" | "unknown";

export type MediaProbeStatus = "ok" | "missing" | "failed" | "skipped";

export type MediaProbe = {
  status: MediaProbeStatus;
  duration_sec?: number;
  width?: number;
  height?: number;
  has_audio?: boolean;
  video_codec?: string;
  audio_codec?: string;
  container?: string;
  note?: string;
};

export type MediaIngestResult = {
  source_type: "upload" | "url";
  stored: boolean;
  /** 站内稳定短地址；转存失败时回退原链接 */
  url: string;
  /** 供应商可直接拉取的绝对地址；转存失败时回退原链接 */
  provider_url: string;
  key?: string;
  file_name: string;
  mime: string;
  size: number;
  media_type: MediaKind;
  probe: MediaProbe;
  ingest_note?: string;
  ingested_at: string;
};

export type MediaIngestOptions = {
  userId?: number | null;
  folder?: string;
};

export const MEDIA_INGEST_MAX_BYTES = 100 * 1024 * 1024;

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp|avif)(?:[?#]|$)/i;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v|avi|mkv|flv|wmv|mpe?g|3gp)(?:[?#]|$)/i;
const AUDIO_EXT = /\.(mp3|wav|m4a|aac|flac|ogg|opus|amr|wma)(?:[?#]|$)/i;

export function mediaKindFromMime(mime: string | null | undefined): MediaKind {
  const clean = (mime ?? "").split(";")[0].trim().toLowerCase();
  if (clean.startsWith("video/")) return "video";
  if (clean.startsWith("audio/")) return "audio";
  if (clean.startsWith("image/")) return "image";
  return "unknown";
}

export function mediaKindFromName(name: string | null | undefined): MediaKind {
  const value = name ?? "";
  if (IMAGE_EXT.test(value)) return "image";
  if (VIDEO_EXT.test(value)) return "video";
  if (AUDIO_EXT.test(value)) return "audio";
  return "unknown";
}

export function mediaKindOf(mime: string | null | undefined, name: string | null | undefined): MediaKind {
  const byMime = mediaKindFromMime(mime);
  return byMime === "unknown" ? mediaKindFromName(name) : byMime;
}

export function probeSummary(probe: MediaProbe, mediaType: MediaKind): string {
  if (probe.status !== "ok") {
    return probe.status === "missing"
      ? "媒体探测不可用"
      : probe.status === "skipped"
        ? "未执行媒体探测"
        : "媒体探测失败";
  }
  const parts: string[] = [];
  if (probe.duration_sec !== undefined) parts.push(`${probe.duration_sec.toFixed(1)} 秒`);
  if (probe.width && probe.height) parts.push(`${probe.width}×${probe.height}`);
  if (mediaType === "video" || mediaType === "audio") parts.push(probe.has_audio ? "含音轨" : "无音轨");
  return parts.join(" · ") || "已探测";
}
