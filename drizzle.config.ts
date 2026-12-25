import { existsSync } from "node:fs";

import { defineConfig } from "drizzle-kit";

// drizzle-kit 不会自动读取 Next.js 的 .env.local
const envFile = ".env.local";
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "",
  },
});
