import { and, desc, eq } from "drizzle-orm";

import { getSessionUser, unauthorized } from "@/server/auth";
import { db } from "@/server/db";
import { reverseTasks } from "@/server/db/schema";
import { toReverseTask } from "@/server/creations";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const url = new URL(request.url);
  const value = (url.searchParams.get("url") ?? "").trim();
  if (!value) return Response.json({ code: 400, message: "缺少链接" }, { status: 400 });

  const conditions = [eq(reverseTasks.userId, session.id), eq(reverseTasks.sourceUrl, value)];
  const operation = url.searchParams.get("operation") ?? "";
  if (operation) conditions.push(eq(reverseTasks.operation, operation));

  const rows = await db
    .select()
    .from(reverseTasks)
    .where(and(...conditions))
    .orderBy(desc(reverseTasks.createTime), desc(reverseTasks.id))
    .limit(1);

  if (!rows.length) {
    return Response.json({ code: 404, message: "暂无解析记录" }, { status: 404 });
  }
  return Response.json({ code: 0, message: "ok", data: toReverseTask(rows[0]) });
}
