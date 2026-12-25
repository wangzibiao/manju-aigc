import { createHash, createHmac } from "node:crypto";

import { inArray } from "drizzle-orm";

import { db } from "@/server/db";
import { siteSettings } from "@/server/db/schema";

/** S3 兼容对象存储：AWS S3 / Cloudflare R2 / 阿里云 OSS / MinIO 共用一套 SigV4。 */
export const STORAGE_CONFIG_KEYS = {
  enabled: "storage.enabled",
  endpoint: "storage.endpoint",
  region: "storage.region",
  bucket: "storage.bucket",
  accessKeyId: "storage.access_key_id",
  secretAccessKey: "storage.secret_access_key",
  forcePathStyle: "storage.force_path_style",
  publicBaseUrl: "storage.public_base_url",
  keyPrefix: "storage.key_prefix",
  signedUrlTtl: "storage.signed_url_ttl",
  originalRetentionDays: "storage.original_retention_days",
  finalRetentionDays: "storage.final_retention_days",
} as const;

export type StorageConfig = {
  enabled: boolean;
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  publicBaseUrl: string;
  keyPrefix: string;
  signedUrlTtl: number;
  originalRetentionDays: number;
  finalRetentionDays: number;
};

const ALL_KEYS = Object.values(STORAGE_CONFIG_KEYS);
const CACHE_MS = 15_000;
let cached: { at: number; config: StorageConfig } | null = null;

function asBool(value: string | undefined, fallback = false): boolean {
  if (!value) return fallback;
  return ["1", "true", "on", "yes"].includes(value.trim().toLowerCase());
}

function asInt(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function buildConfig(map: Map<string, string>): StorageConfig {
  return {
    enabled: asBool(map.get(STORAGE_CONFIG_KEYS.enabled)),
    endpoint: (map.get(STORAGE_CONFIG_KEYS.endpoint) ?? "").trim().replace(/\/+$/, ""),
    region: (map.get(STORAGE_CONFIG_KEYS.region) ?? "").trim() || "auto",
    bucket: (map.get(STORAGE_CONFIG_KEYS.bucket) ?? "").trim(),
    accessKeyId: (map.get(STORAGE_CONFIG_KEYS.accessKeyId) ?? "").trim(),
    secretAccessKey: (map.get(STORAGE_CONFIG_KEYS.secretAccessKey) ?? "").trim(),
    forcePathStyle: asBool(map.get(STORAGE_CONFIG_KEYS.forcePathStyle), true),
    publicBaseUrl: (map.get(STORAGE_CONFIG_KEYS.publicBaseUrl) ?? "").trim().replace(/\/+$/, ""),
    keyPrefix: (map.get(STORAGE_CONFIG_KEYS.keyPrefix) ?? "").trim().replace(/^\/+|\/+$/g, ""),
    signedUrlTtl: asInt(map.get(STORAGE_CONFIG_KEYS.signedUrlTtl), 3600, 60, 604_800),
    originalRetentionDays: asInt(map.get(STORAGE_CONFIG_KEYS.originalRetentionDays), 90, 0, 3650),
    finalRetentionDays: asInt(map.get(STORAGE_CONFIG_KEYS.finalRetentionDays), 0, 0, 3650),
  };
}

export function invalidateStorageConfig(): void {
  cached = null;
}

export async function getStorageConfig(): Promise<StorageConfig> {
  if (process.env.STORAGE_LOCAL_ONLY === "1") {
    cached = null;
    return buildConfig(new Map());
  }
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.config;

  let map = new Map<string, string>();
  try {
    const rows = await db
      .select()
      .from(siteSettings)
      .where(inArray(siteSettings.key, [...ALL_KEYS]));
    map = new Map(rows.map((row) => [row.key, row.value]));
  } catch (cause) {
    console.warn(
      `[object-store] 读取存储配置失败，回退本地磁盘：${cause instanceof Error ? cause.message : "未知错误"}`,
    );
  }
  const config = buildConfig(map);
  if (config.enabled && !isStorageReady(config)) {
    console.warn("[object-store] S3 配置不完整，新上传回退本地磁盘");
  }
  cached = { at: Date.now(), config };
  return config;
}

export function isStorageReady(config: StorageConfig): boolean {
  return Boolean(
    config.enabled &&
      config.endpoint &&
      config.bucket &&
      config.accessKeyId &&
      config.secretAccessKey,
  );
}

function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function amzDate(date = new Date()): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function objectLocation(config: StorageConfig, key: string): { url: URL; canonicalUri: string } {
  const endpoint = new URL(config.endpoint);
  const encodedKey = key.split("/").map(encodeRfc3986).join("/");
  let host = endpoint.host;
  let pathname = endpoint.pathname.replace(/\/+$/, "");
  if (config.forcePathStyle) {
    pathname = `${pathname}/${encodeRfc3986(config.bucket)}/${encodedKey}`;
  } else {
    host = `${config.bucket}.${host}`;
    pathname = `${pathname}/${encodedKey}`;
  }
  const url = new URL(`${endpoint.protocol}//${host}${pathname || "/"}`);
  return { url, canonicalUri: url.pathname || "/" };
}

function normalizeKey(rawKey: string): string {
  const key = rawKey
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment && segment !== "." && segment !== "..")
    .join("/");
  if (!key) throw new Error("对象 key 不能为空");
  if (key.includes("?") || key.includes("#")) throw new Error("对象 key 不合法");
  return key;
}

function withPrefix(config: StorageConfig, key: string): string {
  const clean = normalizeKey(key);
  return config.keyPrefix ? `${config.keyPrefix}/${clean}` : clean;
}

type SignedRequest = {
  url: URL;
  headers: Record<string, string>;
};

function signRequest(
  config: StorageConfig,
  method: "PUT" | "DELETE",
  key: string,
  payloadHash: string,
  extraHeaders: Record<string, string> = {},
): SignedRequest {
  const { url, canonicalUri } = objectLocation(config, withPrefix(config, key));
  const now = new Date();
  const date = amzDate(now);
  const day = date.slice(0, 8);
  const scope = `${day}/${config.region}/s3/aws4_request`;

  const headers: Record<string, string> = {
    host: url.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": date,
    ...Object.fromEntries(
      Object.entries(extraHeaders).map(([name, value]) => [name.toLowerCase(), value.trim()]),
    ),
  };
  const signedHeaderNames = Object.keys(headers).sort();
  const canonicalHeaders = signedHeaderNames
    .map((name) => `${name}:${headers[name]}\n`)
    .join("");
  const signedHeaders = signedHeaderNames.join(";");
  const canonicalRequest = [
    method,
    canonicalUri,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    date,
    scope,
    sha256Hex(canonicalRequest),
  ].join("\n");
  const signingKey = hmac(
    hmac(hmac(hmac(`AWS4${config.secretAccessKey}`, day), config.region), "s3"),
    "aws4_request",
  );
  const signature = createHmac("sha256", signingKey).update(stringToSign).digest("hex");

  return {
    url,
    headers: {
      ...headers,
      authorization:
        `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, ` +
        `SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

function assertReady(config: StorageConfig): void {
  if (!isStorageReady(config)) throw new Error("对象存储未配置");
}

export async function putObject(
  config: StorageConfig,
  key: string,
  body: Uint8Array,
  contentType: string,
): Promise<string> {
  assertReady(config);
  const payloadHash = sha256Hex(body);
  const signed = signRequest(config, "PUT", key, payloadHash, { "content-type": contentType });
  const response = await fetch(signed.url, {
    method: "PUT",
    headers: signed.headers,
    body: body as BodyInit,
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 300);
    throw new Error(`对象存储上传失败（HTTP ${response.status}）${detail ? `：${detail}` : ""}`);
  }
  return withPrefix(config, key);
}

export async function deleteObject(config: StorageConfig, key: string): Promise<void> {
  assertReady(config);
  const signed = signRequest(config, "DELETE", key, sha256Hex(""));
  const response = await fetch(signed.url, {
    method: "DELETE",
    headers: signed.headers,
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok && response.status !== 404) {
    throw new Error(`对象存储删除失败（HTTP ${response.status}）`);
  }
}

export function presignGetUrl(
  config: StorageConfig,
  key: string,
  ttlSeconds = config.signedUrlTtl,
): string {
  assertReady(config);
  const { url, canonicalUri } = objectLocation(config, withPrefix(config, key));
  const now = new Date();
  const date = amzDate(now);
  const day = date.slice(0, 8);
  const scope = `${day}/${config.region}/s3/aws4_request`;
  const ttl = Math.min(604_800, Math.max(60, Math.trunc(ttlSeconds)));
  const query: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${config.accessKeyId}/${scope}`,
    "X-Amz-Date": date,
    "X-Amz-Expires": String(ttl),
    "X-Amz-SignedHeaders": "host",
  };
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((name) => `${encodeRfc3986(name)}=${encodeRfc3986(query[name] ?? "")}`)
    .join("&");
  const canonicalRequest = [
    "GET",
    canonicalUri,
    canonicalQuery,
    `host:${url.host}\n`,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    date,
    scope,
    sha256Hex(canonicalRequest),
  ].join("\n");
  const signingKey = hmac(
    hmac(hmac(hmac(`AWS4${config.secretAccessKey}`, day), config.region), "s3"),
    "aws4_request",
  );
  const signature = createHmac("sha256", signingKey).update(stringToSign).digest("hex");
  return `${url.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

export function publicObjectUrl(config: StorageConfig, key: string, ttlSeconds?: number): string {
  const fullKey = withPrefix(config, key);
  if (config.publicBaseUrl) {
    return `${config.publicBaseUrl}/${fullKey.split("/").map(encodeRfc3986).join("/")}`;
  }
  return presignGetUrl(config, key, ttlSeconds);
}

/** 从站内 /api/media/... 地址还原存储 key。 */
export function storageKeyFromUrl(url: string): string | null {
  const clean = url.trim();
  if (!clean.startsWith("/api/media/")) return null;
  const key = clean.slice("/api/media/".length).split("?")[0] ?? "";
  try {
    return normalizeKey(decodeURIComponent(key));
  } catch {
    return null;
  }
}
