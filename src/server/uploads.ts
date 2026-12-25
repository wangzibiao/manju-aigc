import { absoluteMediaUrl, uploadToStorage } from "@/server/storage";

/**
 * 用户素材上传：S3 就绪写对象存储，否则落本地磁盘。
 * 返回供应商可直接拉取的绝对地址（S3 签名 / 公网基址 + 站内路径）。
 */
const MAX_BYTES = 100 * 1024 * 1024;

const ALLOWED_MIME_PREFIXES = ["image/", "video/", "audio/"];

export type UploadedMedia = {
  url: string;
  fileName: string;
  size: number;
  mime: string;
};

function badRequest(message: string): Error {
  return Object.assign(new Error(message), { status: 400 });
}

export function isUploadFile(value: FormDataEntryValue | null): value is File {
  return value instanceof File && value.size > 0;
}

export async function uploadMedia(file: File): Promise<UploadedMedia> {
  if (file.size <= 0) throw badRequest("上传文件为空");
  if (file.size > MAX_BYTES) throw badRequest("文件超过 100MB，请压缩后重试");
  const mime = file.type || "application/octet-stream";
  if (!ALLOWED_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix))) {
    throw badRequest("仅支持图片、视频或音频文件");
  }

  let stored;
  try {
    stored = await uploadToStorage(file, { folder: "uploads", maxBytes: MAX_BYTES, kind: "original" });
  } catch (cause) {
    if (cause instanceof Error && "status" in cause) throw cause;
    throw new Error(cause instanceof Error ? `上传失败：${cause.message}` : "上传失败");
  }

  return {
    url: await absoluteMediaUrl(stored.url),
    fileName: stored.fileName,
    size: stored.size,
    mime: stored.mime,
  };
}
