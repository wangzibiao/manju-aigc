import { readFile } from "node:fs/promises";
import path from "node:path";

import { getProduct } from "@/server/products";
import { absoluteMediaUrls, storageKeyFromUrl, storageRedirectUrl, uploadRoot } from "@/server/storage";

export const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024;
const MAX_REFERENCE_URLS = 5;

export async function productImageReferenceUrls(userId: number, productId: number): Promise<string[]> {
  const { assets } = await getProduct(userId, productId);
  const images = assets
    .filter((asset) => asset.role !== "video")
    .sort((a, b) => {
      const rank = (role: string) => (role === "main" ? 0 : role === "detail" ? 1 : 2);
      return rank(a.role) - rank(b.role) || a.sort - b.sort || a.id - b.id;
    })
    .map((asset) => asset.url);
  const absolute = await absoluteMediaUrls(images.slice(0, MAX_REFERENCE_URLS));
  return absolute.filter((url) => /^https?:\/\//i.test(url));
}

function httpError(message: string, status: 400 | 404 = 400): Error {
  return Object.assign(new Error(message), { status });
}

export async function fetchMediaBuffer(url: string): Promise<Buffer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw httpError(`图片下载失败（HTTP ${response.status}）`);
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > MAX_DOWNLOAD_BYTES) throw httpError("图片过大，无法处理");
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength > MAX_DOWNLOAD_BYTES) throw httpError("图片过大，无法处理");
  return buffer;
}

export async function loadMediaBuffer(url: string): Promise<Buffer> {
  if (url.startsWith("/api/media/")) {
    const key = storageKeyFromUrl(url);
    if (!key) throw httpError("媒体路径不合法");
    const root = path.resolve(uploadRoot());
    const target = path.resolve(root, key);
    if (target.startsWith(root + path.sep)) {
      try {
        return await readFile(target);
      } catch {
        // S3 对象本地没有文件，走签名地址下载
      }
    }
    const signed = await storageRedirectUrl(key);
    if (!signed) throw httpError("媒体文件不存在", 404);
    return fetchMediaBuffer(signed);
  }
  if (/^https?:\/\//i.test(url)) return fetchMediaBuffer(url);
  throw httpError("暂不支持该图片来源");
}
