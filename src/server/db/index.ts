import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is not set");
}

// Supabase 事务模式连接池（6543）需要关闭 prepared statements。
// 远端连接偶发无响应时，查询/排队/取消都有硬超时兜底，
// 否则一条卡住的查询会永久占满连接池，所有接口停在“加载中”。
// 开发态 HMR 会重复执行本模块，缓存在 globalThis 上避免连接池泄漏。
const globalForDb = globalThis as unknown as { __manjuPg?: ReturnType<typeof postgres> };

/** 默认池大小 10；测试或多实例共用同一池化配额时可用 DB_POOL_MAX 调小。 */
function poolSize(): number {
  const value = Number(process.env.DB_POOL_MAX ?? "");
  if (!Number.isFinite(value) || value < 1) return 10;
  return Math.min(50, Math.floor(value));
}

const client =
  globalForDb.__manjuPg ??
  postgres(connectionString, {
    prepare: false,
    // 事务池一次只跑一个事务：开启流水线并发会丢响应、占死连接，
    // 表现为接口卡 30s 后随机失败（看板、登录校验都中过招）。
    max_pipeline: 1,
    max: poolSize(),
    connect_timeout: 10,
    idle_timeout: 60,
    max_lifetime: 60 * 30,
    keep_alive: 30,
    query_timeout: 30,
    queue_timeout: 20,
    cancel_timeout: 5,
  });

if (process.env.NODE_ENV !== "production") {
  globalForDb.__manjuPg = client;
}

export const db = drizzle(client, { schema });
export * from "./schema";
