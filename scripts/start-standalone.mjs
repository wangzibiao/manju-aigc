#!/usr/bin/env node
/**
 * 生产模式启动脚本。
 * 先把 standalone 需要的静态资源与环境变量补齐，再启动 node .next/standalone/server.js。
 * 用法：npm run start:prod（可用 PORT=3002 覆盖端口）
 */
import { spawn } from "node:child_process";
import { cpSync, existsSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const standalone = path.join(root, ".next", "standalone");
const serverFile = path.join(standalone, "server.js");

if (!existsSync(serverFile)) {
  console.error("[start:prod] 未找到 .next/standalone/server.js，请先执行 npm run build");
  process.exit(1);
}

function copyIntoStandalone(source, target) {
  if (!existsSync(source)) return;
  rmSync(target, { recursive: true, force: true });
  cpSync(source, target, { recursive: true });
  console.log(`[start:prod] 已同步 ${path.relative(root, source)}`);
}

copyIntoStandalone(path.join(root, ".next", "static"), path.join(standalone, ".next", "static"));
copyIntoStandalone(path.join(root, "public"), path.join(standalone, "public"));

for (const name of [".env.local", ".env.production.local", ".env.production", ".env"]) {
  const source = path.join(root, name);
  if (!existsSync(source)) continue;
  cpSync(source, path.join(standalone, name), { force: true });
  console.log(`[start:prod] 已同步 ${name}`);
}

const port = process.env.PORT || "3000";
// Next standalone 会把 cwd 切到 .next/standalone；上传目录固定在项目根，避免重建后丢失
const mediaDir = process.env.MEDIA_DIR?.trim() || path.join(root, ".data", "uploads");
console.log(`[start:prod] 启动生产服务 http://localhost:${port}`);
console.log(`[start:prod] 媒体目录 ${mediaDir}`);

const child = spawn(process.execPath, [serverFile], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, NODE_ENV: "production", PORT: port, MEDIA_DIR: mediaDir },
});

child.on("exit", (code) => process.exit(code ?? 0));
