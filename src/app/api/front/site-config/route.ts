import { db } from "@/server/db";
import { siteSettings } from "@/server/db/schema";

export const dynamic = "force-dynamic";

export async function GET() {
  const rows = await db.select().from(siteSettings);
  const config: Record<string, string> = {};
  for (const row of rows) {
    if (row.key === "products.workbench_whitelist") continue;
    if (row.value !== "") config[row.key] = row.value;
  }
  return Response.json({ code: 0, message: "ok", data: config });
}
