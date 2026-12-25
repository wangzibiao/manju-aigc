import { eq } from "drizzle-orm";

import { db } from "@/server/db";
import { scenarios } from "@/server/db/schema";

export type LegacyMatch = {
  scenarioSlug: string;
  path: string;
};

/** 默认开启：只有显式设置 SCENARIO_LEGACY_REDIRECT=0/false/off 才整体回滚到旧工作台。 */
export function legacyRedirectEnabled(): boolean {
  const value = (process.env.SCENARIO_LEGACY_REDIRECT ?? "").trim().toLowerCase();
  return !["0", "false", "off"].includes(value);
}

function normalizePath(pathname: string): string {
  const value = pathname.trim().split("?")[0];
  if (!value) return "";
  return value.length > 1 && value.endsWith("/") ? value.slice(0, -1) : value;
}

export async function findLegacyScenario(pathname: string): Promise<LegacyMatch | null> {
  const normalized = normalizePath(pathname);
  if (!normalized) return null;

  const rows = await db
    .select({ slug: scenarios.slug, legacyPaths: scenarios.legacyPaths })
    .from(scenarios)
    .where(eq(scenarios.status, "published"))
    .limit(500);

  for (const row of rows) {
    const paths = Array.isArray(row.legacyPaths) ? row.legacyPaths : [];
    const hit = paths.some(
      (item) => typeof item === "string" && normalizePath(item) === normalized,
    );
    if (hit) return { scenarioSlug: row.slug, path: normalized };
  }
  return null;
}
