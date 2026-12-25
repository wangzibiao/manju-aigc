import { existsSync } from "node:fs";
import { resolve } from "node:path";

const envFile = resolve(process.cwd(), ".env.local");

if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

const databaseUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("测试需要 DATABASE_URL（或 TEST_DATABASE_URL）指向可读写的 PostgreSQL");
}
process.env.DATABASE_URL = databaseUrl;
// 测试进程与开发服务器共用同一个池化实例，限制连接数避免挤占配额。
process.env.DB_POOL_MAX = process.env.DB_POOL_MAX ?? "3";
