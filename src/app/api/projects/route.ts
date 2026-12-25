import { and, count, desc, eq, isNull } from "drizzle-orm";

import { recordEvent } from "@/server/analytics";
import { db, projects } from "@/server/db";
import { getSessionUser, unauthorized } from "@/server/auth";
import { dispatchWebhookEvent } from "@/server/open-api";

export const dynamic = "force-dynamic";

function ok<T>(data: T): Response {
  return Response.json({ code: 0, message: "ok", data });
}

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

export async function GET(request: Request) {
  const user = await getSessionUser(request);
  if (!user) return unauthorized();

  const { searchParams } = new URL(request.url);
  const type = searchParams.get("type")?.trim();
  const status = searchParams.get("status")?.trim();
  const limit = Math.min(Math.max(Number(searchParams.get("limit")) || 20, 1), 100);
  const offset = Math.max(Number(searchParams.get("offset")) || 0, 0);

  const filters = [
    eq(projects.externalUserId, String(user.id)),
    isNull(projects.deletedAt),
  ];
  if (type) filters.push(eq(projects.type, type));
  if (status) filters.push(eq(projects.status, status));
  const where = and(...filters);

  const [items, totalRows] = await Promise.all([
    db
      .select()
      .from(projects)
      .where(where)
      .orderBy(desc(projects.updateTime))
      .limit(limit)
      .offset(offset),
    db.select({ value: count() }).from(projects).where(where),
  ]);

  return ok({ items, total: totalRows[0]?.value ?? 0, limit, offset });
}

export async function POST(request: Request) {
  const user = await getSessionUser(request);
  if (!user) return unauthorized();

  const body = (await request.json().catch(() => null)) as
    | { type?: unknown; title?: unknown; meta?: unknown; coverUrl?: unknown }
    | null;
  if (!body) return fail("请求体格式错误");

  const type = typeof body.type === "string" && body.type.trim() ? body.type.trim() : "comic";
  const title = typeof body.title === "string" ? body.title.trim().slice(0, 255) : "";
  const coverUrl = typeof body.coverUrl === "string" ? body.coverUrl.trim() : null;
  const meta =
    body.meta && typeof body.meta === "object" && !Array.isArray(body.meta) ? body.meta : {};

  const [created] = await db
    .insert(projects)
    .values({
      externalUserId: String(user.id),
      type,
      title,
      coverUrl,
      meta,
      status: "draft",
      currentStep: 0,
    })
    .returning();

  await recordEvent({
    eventName: "project_create",
    externalUserId: String(user.id),
    agentId: user.agent_id > 0 ? String(user.agent_id) : "",
    projectId: created.id,
    page: "/console",
    source: "server",
    props: { type },
  });
  await dispatchWebhookEvent("project.created", {
    projectId: created.id,
    externalUserId: String(user.id),
    agentId: user.agent_id,
    type,
    title,
  });

  return ok(created);
}
