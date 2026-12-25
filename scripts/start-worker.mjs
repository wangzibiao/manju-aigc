#!/usr/bin/env node
/**
 * 独立 Worker 进程：不启动 Next HTTP 服务，只跑任务队列与 Run 执行器。
 * 与 Web 进程通过数据库租约互斥；用法：npm run worker。
 * Web 端需设置 AI_TASK_WORKER=0，避免同一部署里重复起 Worker。
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bundle = path.join(root, ".next", "worker", "worker.mjs");

if (!existsSync(bundle)) {
  console.error("[start:worker] 未找到 .next/worker/worker.mjs，请先执行 npm run build");
  process.exit(1);
}

// Next 的优先级：.env.local > .env.production.local > .env.production > .env。
// loadEnvFile 不覆盖已有变量，因此高优先级先加载，后者只补缺失键。
for (const name of [".env.local", ".env.production.local", ".env.production", ".env"]) {
  const file = path.join(root, name);
  if (!existsSync(file)) continue;
  try {
    process.loadEnvFile(file);
  } catch (cause) {
    console.warn(`[start:worker] 读取 ${name} 失败：${cause instanceof Error ? cause.message : "未知错误"}`);
  }
}

const mediaDir = process.env.MEDIA_DIR?.trim() || path.join(root, ".data", "uploads");
console.log(`[start:worker] 启动独立 Worker，媒体目录 ${mediaDir}`);

const child = spawn(process.execPath, [bundle], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, NODE_ENV: "production", MEDIA_DIR: mediaDir },
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}

child.on("exit", (code) => process.exit(code ?? 0));
