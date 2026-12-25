import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // 测试直接读写同一个数据库：串行执行，避免跨文件互相污染。
    fileParallelism: false,
    sequence: { concurrent: false },
    setupFiles: ["tests/setup.ts"],
    hookTimeout: 60_000,
    testTimeout: 60_000,
  },
});
