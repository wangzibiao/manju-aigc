import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, readdir, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import { and, eq, isNotNull, lte } from "drizzle-orm";

import { db } from "@/server/db";
import { storageObjects } from "@/server/db/schema";
import {
  deleteObject,
  getStorageConfig,
  isStorageReady,
  presignGetUrl,
  publicObjectUrl,
  putObject,
  storageKeyFromUrl,
  type StorageConfig,
} from "@/server/object-store";
import { uploadToTmpfile } from "@/server/tmpfile";

const MAX_DEFAULT_BYTES = 200 * 1024 * 1024;

export const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
};

export const MIME_BY_EXT: Record<string, string> = Object.entries(EXT_BY_MIME).reduce<
  Record<string, string>
>((acc, [mime, ext]) => {
  acc[ext] = mime;
  return acc;
}, {});

export function uploadRoot(): string {
  return process.env.MEDIA_DIR || path.join(process.cwd(), ".data", "uploads");
}

export function mediaMime(fileName: string): string {
  const ext = path.extname(fileName).slice(1).toLowerCase();
  return MIME_BY_EXT[ext] || "application/octet-stream";
}

function formatLimit(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${Math.round(bytes / 1024 / 1024)}MB`
    : `${Math.round(bytes / 1024)}KB`;
}

function cleanFolder(folder: string): string {
  const segments = folder
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => /^[a-zA-Z0-9_-]+$/.test(segment));
  return segments.join("/") || "misc";
}

function expiresAtFor(config: StorageConfig, kind: "original" | "final"): Date | null {
  const days = kind === "final" ? config.finalRetentionDays : config.originalRetentionDays;
  if (days <= 0) return null;
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}

export type StoredUpload = {
  url: string;
  key: string;
  backend: "s3" | "local";
  size: number;
  mime: string;
  fileName: string;
  expiresAt: Date | null;
};

export type StorageStatus = {
  enabled: boolean;
  ready: boolean;
  backend: "s3" | "local";
  reason: string;
  endpointHost: string;
  bucket: string;
  region: string;
  forcePathStyle: boolean;
  publicBaseUrl: string;
  keyPrefix: string;
  signedUrlTtl: number;
  originalRetentionDays: number;
  finalRetentionDays: number;
};

export async function storageStatus(): Promise<StorageStatus> {
  const config = await getStorageConfig();
  const missing = [
    !config.endpoint && "endpoint",
    !config.bucket && "bucket",
    !config.accessKeyId && "AccessKey",
    !config.secretAccessKey && "SecretKey",
  ].filter(Boolean);
  let reason = "s3";
  if (!config.enabled) reason = "未启用，使用本地磁盘";
  else if (missing.length) reason = `缺少 ${missing.join("/")}，回退本地磁盘`;
  let endpointHost = "";
  try {
    endpointHost = config.endpoint ? new URL(config.endpoint).host : "";
  } catch {
    endpointHost = config.endpoint;
  }
  return {
    enabled: config.enabled,
    ready: isStorageReady(config),
    backend: isStorageReady(config) ? "s3" : "local",
    reason,
    endpointHost,
    bucket: config.bucket,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    publicBaseUrl: config.publicBaseUrl,
    keyPrefix: config.keyPrefix,
    signedUrlTtl: config.signedUrlTtl,
    originalRetentionDays: config.originalRetentionDays,
    finalRetentionDays: config.finalRetentionDays,
  };
}

async function recordObject(input: {
  key: string;
  backend: "s3" | "local";
  userId?: number | null;
  folder: string;
  fileName: string;
  contentType: string;
  size: number;
  kind: "original" | "final";
  expiresAt: Date | null;
  meta?: Record<string, unknown>;
  upsert?: boolean;
}): Promise<boolean> {
  const values = {
    key: input.key,
    backend: input.backend,
    userId: input.userId ?? null,
    folder: input.folder,
    fileName: input.fileName,
    contentType: input.contentType,
    size: input.size,
    url: `/api/media/${input.key}`,
    kind: input.kind,
    expiresAt: input.expiresAt,
    meta: input.meta ?? {},
  };
  try {
    if (input.upsert) {
      await db
        .insert(storageObjects)
        .values(values)
        .onConflictDoUpdate({
          target: storageObjects.key,
          set: {
            ...values,
            status: "active",
            deletedAt: null,
            updateTime: new Date(),
          },
        });
    } else {
      await db
        .insert(storageObjects)
        .values(values)
        .onConflictDoNothing({ target: storageObjects.key });
    }
    return true;
  } catch (cause) {
    // 台账写入失败不阻断本地文件读取；S3 对象则依赖台账重定向，由调用方决定是否回滚
    console.warn(
      `[storage] 记录对象台账失败（${input.key}）：${cause instanceof Error ? cause.message : "未知错误"}`,
    );
    return false;
  }
}

/**
 * 上传入口：S3 配置就绪写对象存储，否则落本地磁盘。
 * 返回的 url 始终是站内稳定地址 `/api/media/<key>`，媒体路由负责重定向到签名地址。
 */
export async function uploadToStorage(
  file: File,
  options: { folder: string; userId?: number | null; kind?: "original" | "final"; maxBytes?: number } = {
    folder: "misc",
  },
): Promise<StoredUpload> {
  const maxBytes = options.maxBytes ?? MAX_DEFAULT_BYTES;
  if (!(file instanceof File) || file.size === 0) {
    throw Object.assign(new Error("请选择文件"), { status: 400 });
  }
  if (file.size > maxBytes) {
    throw Object.assign(new Error(`文件过大，请控制在 ${formatLimit(maxBytes)} 以内`), {
      status: 400,
    });
  }
  const ext = EXT_BY_MIME[file.type];
  if (!ext) {
    throw Object.assign(new Error(`不支持的文件类型：${file.type || "未知"}`), { status: 400 });
  }

  const folder = cleanFolder(options.folder);
  const fileName = file.name || `upload.${ext}`;
  const key = `${folder}/${Date.now().toString(36)}-${randomUUID()}.${ext}`;
  const kind = options.kind ?? "final";
  const config = await getStorageConfig();
  const ready = isStorageReady(config);
  const expiresAt = expiresAtFor(config, kind);

  if (ready) {
    const body = new Uint8Array(await file.arrayBuffer());
    try {
      await putObject(config, key, body, file.type);
    } catch (cause) {
      throw Object.assign(
        new Error(cause instanceof Error ? cause.message : "对象存储上传失败"),
        { status: 502 },
      );
    }
    const recorded = await recordObject({
      key,
      backend: "s3",
      userId: options.userId ?? null,
      folder,
      fileName,
      contentType: file.type,
      size: file.size,
      kind,
      expiresAt,
    });
    if (!recorded) {
      deleteObject(config, key).catch(() => undefined);
      throw Object.assign(new Error("对象存储台账写入失败，请稍后重试"), { status: 502 });
    }
    return {
      url: `/api/media/${key}`,
      key,
      backend: "s3",
      size: file.size,
      mime: file.type,
      fileName,
      expiresAt,
    };
  }

  const dir = path.join(uploadRoot(), folder);
  await mkdir(dir, { recursive: true });
  const target = path.join(dir, path.basename(key));
  try {
    await pipeline(Readable.fromWeb(file.stream() as never), createWriteStream(target));
  } catch (cause) {
    await unlink(target).catch(() => undefined);
    throw Object.assign(
      new Error(cause instanceof Error ? `文件保存失败：${cause.message}` : "文件保存失败"),
      { status: 500 },
    );
  }
  await recordObject({
    key,
    backend: "local",
    userId: options.userId ?? null,
    folder,
    fileName,
    contentType: file.type,
    size: file.size,
    kind,
    expiresAt,
  });
  return {
    url: `/api/media/${key}`,
    key,
    backend: "local",
    size: file.size,
    mime: file.type,
    fileName,
    expiresAt,
  };
}

let tmpfileWarned = false;

/** 本地对象在既无对象存储也无公开域名时，临时转存到匿名文件服务供供应商拉取。 */
async function tmpfileUrlForLocal(key: string): Promise<string | null> {
  const local = await resolveLocalMedia(key.split("/"));
  if (!local) return null;
  try {
    const buffer = await readFile(local.filePath);
    const fileName = path.posix.basename(key);
    const file = new File([new Uint8Array(buffer)], fileName, { type: mediaMime(fileName) });
    return await uploadToTmpfile(file);
  } catch (cause) {
    if (!tmpfileWarned) {
      tmpfileWarned = true;
      console.warn(
        `[storage] 临时转存失败（${cause instanceof Error ? cause.message : "未知错误"}），继续使用本地地址`,
      );
    }
    return null;
  }
}

/** 站内 /api/media 地址转成供应商可直接拉取的绝对地址（S3 签名或公网基址）。 */
export async function absoluteMediaUrl(url: string): Promise<string> {
  const clean = url.trim();
  if (/^https?:\/\//i.test(clean)) return clean;
  const key = storageKeyFromUrl(clean);
  if (!key) return clean;
  const config = await getStorageConfig();
  if (isStorageReady(config)) return publicObjectUrl(config, key);
  const relative = clean.replace(/^\/+/, "");
  if (config.publicBaseUrl) return `${config.publicBaseUrl}/${relative}`;
  const base = (process.env.PUBLIC_BASE_URL || process.env.NEXT_PUBLIC_SITE_URL || "")
    .trim()
    .replace(/\/+$/, "");
  if (base) return `${base}/${relative}`;
  const tmp = await tmpfileUrlForLocal(key);
  if (tmp) return tmp;
  return `http://localhost:${process.env.PORT || 3000}/${relative}`;
}

/** 批量把内部媒体地址转绝对地址，非内部地址原样返回。 */
export async function absoluteMediaUrls(urls: string[]): Promise<string[]> {
  return Promise.all(urls.map((url) => absoluteMediaUrl(url)));
}

export async function getObjectBackend(key: string): Promise<"s3" | "local" | null> {
  try {
    const [row] = await db
      .select({ backend: storageObjects.backend, status: storageObjects.status })
      .from(storageObjects)
      .where(eq(storageObjects.key, key))
      .limit(1);
    if (!row || row.status !== "active") return null;
    return row.backend === "s3" ? "s3" : "local";
  } catch {
    return null;
  }
}

/** S3 对象的签名跳转地址；未配置或不认识时返回 null。 */
export async function storageRedirectUrl(key: string): Promise<string | null> {
  if ((await getObjectBackend(key)) !== "s3") return null;
  const config = await getStorageConfig();
  if (!isStorageReady(config)) return null;
  return presignGetUrl(config, key);
}

async function unlinkLocalKey(key: string): Promise<void> {
  const root = path.resolve(uploadRoot());
  const target = path.resolve(root, key);
  if (!target.startsWith(root + path.sep)) return;
  await unlink(target).catch(() => undefined);
}

/** 删除对象（S3 + 本地残留 + 台账置 deleted）；外链与 data URL 不动。 */
export async function deleteStoredMedia(url: string | null | undefined): Promise<void> {
  if (!url) return;
  const key = storageKeyFromUrl(url);
  if (!key) return;

  let backend: string | null = null;
  try {
    const [row] = await db
      .select({ backend: storageObjects.backend })
      .from(storageObjects)
      .where(eq(storageObjects.key, key))
      .limit(1);
    backend = row?.backend ?? null;
  } catch (cause) {
    console.warn(
      `[storage] 查询待删对象失败（${key}）：${cause instanceof Error ? cause.message : "未知错误"}`,
    );
  }

  if (backend === "s3") {
    const config = await getStorageConfig();
    if (isStorageReady(config)) {
      try {
        await deleteObject(config, key);
      } catch (cause) {
        console.warn(
          `[storage] 删除 S3 对象失败（${key}）：${cause instanceof Error ? cause.message : "未知错误"}`,
        );
      }
    }
  }
  await unlinkLocalKey(key);

  try {
    await db
      .update(storageObjects)
      .set({ status: "deleted", deletedAt: new Date(), updateTime: new Date() })
      .where(eq(storageObjects.key, key));
  } catch {
    // 台账清理失败不影响用户侧删除结果
  }
}

export type CleanupResult = {
  scanned: number;
  deleted: number;
  failed: number;
  samples: string[];
};

/** 清理到期对象：默认只处理原始文件（成品默认永久保留）。 */
export async function cleanupExpiredObjects(options: { limit?: number } = {}): Promise<CleanupResult> {
  const limit = Math.min(500, Math.max(1, options.limit ?? 100));
  const now = new Date();
  const rows = await db
    .select()
    .from(storageObjects)
    .where(
      and(
        eq(storageObjects.status, "active"),
        isNotNull(storageObjects.expiresAt),
        lte(storageObjects.expiresAt, now),
      ),
    )
    .limit(limit);

  const config = await getStorageConfig();
  const result: CleanupResult = { scanned: rows.length, deleted: 0, failed: 0, samples: [] };
  for (const row of rows) {
    try {
      if (row.backend === "s3" && isStorageReady(config)) {
        await deleteObject(config, row.key);
      }
      await unlinkLocalKey(row.key);
      await db
        .update(storageObjects)
        .set({ status: "deleted", deletedAt: now, updateTime: now })
        .where(eq(storageObjects.id, row.id));
      result.deleted += 1;
      if (result.samples.length < 10) result.samples.push(row.key);
    } catch (cause) {
      result.failed += 1;
      console.warn(
        `[storage] 清理对象失败（${row.key}）：${cause instanceof Error ? cause.message : "未知错误"}`,
      );
    }
  }
  return result;
}

export type MigrationResult = {
  dryRun: boolean;
  ready: boolean;
  scanned: number;
  migrated: number;
  skipped: number;
  failed: number;
  localDeleted: number;
  keys: string[];
  errors: string[];
};

async function listLocalFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string, prefix: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const key = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(path.join(dir, entry.name), key);
      } else if (entry.isFile()) {
        out.push(key);
      }
    }
  }
  await walk(root, "");
  return out;
}

/**
 * 把本地 `.data/uploads` 存量文件搬到 S3。
 * 默认 dry-run；key 保持原相对路径，迁移成功后站内短地址无需改库。
 */
export async function migrateLocalUploadsToS3(
  options: { dryRun?: boolean; limit?: number; deleteLocal?: boolean } = {},
): Promise<MigrationResult> {
  const dryRun = options.dryRun ?? true;
  const limit = Math.min(1000, Math.max(1, options.limit ?? 100));
  const deleteLocal = options.deleteLocal ?? false;
  const config = await getStorageConfig();
  const ready = isStorageReady(config);
  const result: MigrationResult = {
    dryRun,
    ready,
    scanned: 0,
    migrated: 0,
    skipped: 0,
    failed: 0,
    localDeleted: 0,
    keys: [],
    errors: [],
  };
  if (!dryRun && !ready) {
    result.errors.push("S3 配置未就绪，无法执行迁移");
    return result;
  }

  let tracked = new Set<string>();
  try {
    const rows = await db
      .select({ key: storageObjects.key, backend: storageObjects.backend })
      .from(storageObjects)
      .where(eq(storageObjects.backend, "s3"));
    tracked = new Set(rows.map((row) => row.key));
  } catch {
    tracked = new Set();
  }

  const root = path.resolve(uploadRoot());
  const files = await listLocalFiles(root);
  result.scanned = files.length;
  const candidates = files.filter(
    (key) => /^[a-zA-Z0-9_-]+\/[a-zA-Z0-9._-]+$/.test(key) && !tracked.has(key),
  );
  result.skipped = files.length - candidates.length;

  for (const key of candidates) {
    if (result.keys.length >= limit) break;
    result.keys.push(key);
    if (dryRun) continue;
    try {
      const filePath = path.resolve(root, key);
      if (!filePath.startsWith(root + path.sep)) throw new Error("路径越界");
      const buffer = await readFile(filePath);
      const info = await stat(filePath);
      const mime = mediaMime(key);
      await putObject(config, key, new Uint8Array(buffer), mime);
      // 存量文件多为后台上传与成品，按永久成品归档；台账 upsert 修正旧的 local 行
      const recorded = await recordObject({
        key,
        backend: "s3",
        folder: path.posix.dirname(key) === "." ? "" : path.posix.dirname(key),
        fileName: path.posix.basename(key),
        contentType: mime,
        size: info.size,
        kind: "final",
        expiresAt: null,
        meta: { migratedFrom: "local" },
        upsert: true,
      });
      if (!recorded) throw new Error("台账写入失败，保留本地文件");
      result.migrated += 1;
      if (deleteLocal) {
        await unlink(filePath).catch(() => undefined);
        result.localDeleted += 1;
      }
    } catch (cause) {
      result.failed += 1;
      if (result.errors.length < 10) {
        result.errors.push(`${key}：${cause instanceof Error ? cause.message : "未知错误"}`);
      }
    }
  }
  result.skipped += Math.max(0, candidates.length - result.keys.length);
  return result;
}

/** 供测试或运维补录：把已有 key 标成 S3。 */
export async function markObjectBackend(key: string, backend: "s3" | "local"): Promise<void> {
  const existing = await db
    .select({ id: storageObjects.id })
    .from(storageObjects)
    .where(eq(storageObjects.key, key))
    .limit(1);
  if (existing.length) {
    await db
      .update(storageObjects)
      .set({ backend, status: "active", updateTime: new Date() })
      .where(eq(storageObjects.key, key));
    return;
  }
  await recordObject({
    key,
    backend,
    folder: path.posix.dirname(key) === "." ? "" : path.posix.dirname(key),
    fileName: path.posix.basename(key),
    contentType: mediaMime(key),
    size: 0,
    kind: "final",
    expiresAt: null,
  });
}

/** 保留本地文件读取能力给媒体路由（S3 对象不走这里）。 */
export async function resolveLocalMedia(
  segments: string[],
): Promise<{ filePath: string; size: number } | null> {
  if (!segments.length) return null;
  const relative = segments.join("/");
  if (!/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9._-]+)+$/.test(relative) || relative.includes("..")) {
    return null;
  }
  const root = path.resolve(uploadRoot());
  const filePath = path.resolve(root, relative);
  if (!filePath.startsWith(root + path.sep)) return null;
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return null;
    return { filePath, size: info.size };
  } catch {
    return null;
  }
}

export { storageKeyFromUrl };
export type { StorageConfig };
