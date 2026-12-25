#!/usr/bin/env node
/**
 * 构建独立 Worker 包：把任务队列与 Run 执行器打成一个 node 脚本。
 * 用法：npm run build:worker（npm run build 会在 next build 后自动执行）
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

await build({
  entryPoints: [path.join(root, "src", "server", "tasks", "standalone.ts")],
  outfile: path.join(root, ".next", "worker", "worker.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  // 依赖留在 node_modules，只打包项目源码（含 @/ 别名）
  packages: "external",
  tsconfig: path.join(root, "tsconfig.json"),
  sourcemap: true,
  logLevel: "warning",
});

console.log("[build:worker] 已生成 .next/worker/worker.mjs");
