import { and, eq, gte, lt, sql } from "drizzle-orm";

import { db } from "@/server/db";
import { apiRateLimitEvents } from "@/server/db/schema";

type LockRow = { locked: boolean };

type MemoryBucket = { count: number; resetAt: number };

const globalRateLimit = globalThis as typeof globalThis & {
  __rateLimitBuckets?: Map<string, MemoryBucket>;
};

const memoryBuckets: Map<string, MemoryBucket> =
  globalRateLimit.__rateLimitBuckets ?? (globalRateLimit.__rateLimitBuckets = new Map());

const LOGIN_FAILURE_LIMIT = 10;
const LOGIN_FAILURE_WINDOW_MS = 15 * 60_000;
const LOGIN_IP_FAILURE_LIMIT = 50;
const REGISTER_LIMIT = 20;
const REGISTER_WINDOW_MS = 60 * 60_000;

export class RateLimitError extends Error {
  readonly status = 429;
  readonly retryAfter: number;

  constructor(message: string, retryAfterSeconds = 60) {
    super(message);
    this.name = "RateLimitError";
    this.retryAfter = Math.max(1, Math.ceil(retryAfterSeconds));
    Object.setPrototypeOf(this, RateLimitError.prototype);
  }
}

function currentBucket(key: string, now: number): MemoryBucket | undefined {
  const bucket = memoryBuckets.get(key);
  if (!bucket) return undefined;
  if (bucket.resetAt <= now) {
    memoryBuckets.delete(key);
    return undefined;
  }
  return bucket;
}

function retryAfterOf(bucket: MemoryBucket, now: number): number {
  return Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
}

function incrementBucket(key: string, windowMs: number): MemoryBucket {
  const now = Date.now();
  const existing = currentBucket(key, now);
  if (existing) {
    existing.count += 1;
    return existing;
  }
  const created: MemoryBucket = { count: 1, resetAt: now + windowMs };
  memoryBuckets.set(key, created);
  return created;
}

/** 进程内固定窗口限流（登录防刷、通知/运行创建等轻量场景）。 */
export function checkRateLimit(options: {
  key: string;
  limit: number;
  windowMs: number;
  message?: string;
}): void {
  const now = Date.now();
  const bucket = currentBucket(options.key, now);
  if (bucket && bucket.count >= options.limit) {
    throw new RateLimitError(
      options.message ?? "请求过于频繁，请稍后再试",
      retryAfterOf(bucket, now),
    );
  }
  incrementBucket(options.key, options.windowMs);
}

function loginFailureKey(scope: string, username: string): string {
  return `login-fail:${scope}:${username.trim().toLowerCase()}`;
}

function loginIpFailureKey(scope: string, ip: string): string {
  return `login-ip-fail:${scope}:${ip}`;
}

export function assertLoginAllowed(scope: string, username: string, ip = ""): void {
  const now = Date.now();
  const userBucket = currentBucket(loginFailureKey(scope, username), now);
  if (userBucket && userBucket.count >= LOGIN_FAILURE_LIMIT) {
    throw new RateLimitError(
      "登录失败次数过多，请稍后再试",
      retryAfterOf(userBucket, now),
    );
  }
  if (ip) {
    const ipBucket = currentBucket(loginIpFailureKey(scope, ip), now);
    if (ipBucket && ipBucket.count >= LOGIN_IP_FAILURE_LIMIT) {
      throw new RateLimitError(
        "当前网络登录失败次数过多，请稍后再试",
        retryAfterOf(ipBucket, now),
      );
    }
  }
}

export function recordLoginFailure(scope: string, username: string, ip = ""): void {
  incrementBucket(loginFailureKey(scope, username), LOGIN_FAILURE_WINDOW_MS);
  if (ip) incrementBucket(loginIpFailureKey(scope, ip), LOGIN_FAILURE_WINDOW_MS);
}

export function recordLoginSuccess(scope: string, username: string): void {
  memoryBuckets.delete(loginFailureKey(scope, username));
}

export function assertRegisterAllowed(ip = ""): void {
  const now = Date.now();
  const bucket = currentBucket(`register:${ip || "unknown"}`, now);
  if (bucket && bucket.count >= REGISTER_LIMIT) {
    throw new RateLimitError("注册过于频繁，请稍后再试", retryAfterOf(bucket, now));
  }
}

export function recordRegisterAttempt(ip = ""): void {
  incrementBucket(`register:${ip || "unknown"}`, REGISTER_WINDOW_MS);
}

/**
 * 共享滑动窗口限流：按 bucketKey 串行化事务并在窗口内计数。
 * 多实例共用 api_rate_limit_events 表，避免进程内计数在扩容/重启后失真。
 */
export async function consumeRateLimit(
  bucketKey: string,
  limit: number,
  windowMs: number,
): Promise<boolean> {
  if (!Number.isFinite(limit) || limit <= 0) return true;
  const key = bucketKey.slice(0, 160);
  return db.transaction(async (tx) => {
    const locked = await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${key})) is not null as locked`,
    );
    void (locked as unknown as LockRow[]);
    const since = new Date(Date.now() - windowMs);
    await tx
      .delete(apiRateLimitEvents)
      .where(
        and(eq(apiRateLimitEvents.bucketKey, key), lt(apiRateLimitEvents.createTime, since)),
      );
    const rows = await tx
      .select({ value: sql<number>`count(*)::int` })
      .from(apiRateLimitEvents)
      .where(
        and(eq(apiRateLimitEvents.bucketKey, key), gte(apiRateLimitEvents.createTime, since)),
      );
    const used = Number(rows[0]?.value ?? 0);
    if (used >= limit) return false;
    await tx.insert(apiRateLimitEvents).values({ bucketKey: key });
    return true;
  });
}
