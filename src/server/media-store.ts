import { ManageError } from "@/server/manage-shared";
import {
  deleteStoredMedia,
  mediaMime,
  resolveLocalMedia,
  uploadRoot,
  uploadToStorage,
} from "@/server/storage";

export { mediaMime, uploadRoot };

/**
 * 上传文件统一入口：S3 就绪写对象存储，否则落本地磁盘。
 * 库里只存 /api/media/... 短地址，由媒体路由按后端重定向或流式返回。
 */
export async function saveUploadedMedia(
  file: File,
  folder: string,
  maxBytes = 200 * 1024 * 1024,
  kind: "original" | "final" = "final",
): Promise<string> {
  try {
    const stored = await uploadToStorage(file, { folder, maxBytes, kind });
    return stored.url;
  } catch (cause) {
    if (cause instanceof ManageError) throw cause;
    throw new ManageError(cause instanceof Error ? cause.message : "文件保存失败");
  }
}

/** 删除本站上传对象；外链与 data URL 一律不动。 */
export async function deleteUploadedMedia(url: string | null | undefined): Promise<void> {
  await deleteStoredMedia(url);
}

export async function resolveMediaFile(
  segments: string[],
): Promise<{ filePath: string; size: number } | null> {
  return resolveLocalMedia(segments);
}

export function parseRange(
  header: string | null,
  size: number,
): { start: number; end: number } | "invalid" | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return "invalid";
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return "invalid";
  let start: number;
  let end: number;
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) return "invalid";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd ? Number(rawEnd) : size - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return "invalid";
  return { start, end: Math.min(end, size - 1) };
}
