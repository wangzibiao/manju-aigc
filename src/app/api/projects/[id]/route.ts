import { and, eq, isNull } from "drizzle-orm";

import { db, projects } from "@/server/db";
import { getSessionUser, unauthorized } from "@/server/auth";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

function ok<T>(data: T): Response {
  return Response.json({ code: 0, message: "ok", data });
}

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

function parseId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

async function findOwned(id: number, userId: number) {
  const [row] = await db
    .select()
    .from(projects)
    .where(
      and(
        eq(projects.id, id),
        eq(projects.externalUserId, String(userId)),
        isNull(projects.deletedAt),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function GET(request: Request, { params }: Context) {
  const user = await getSessionUser(request);
  if (!user) return unauthorized();

  const id = parseId((await params).id);
  if (!id) return fail("项目 ID 无效");

  const project = await findOwned(id, user.id);
  if (!project) return fail("项目不存在", 404);

  return ok(project);
}

export async function PATCH(request: Request, { params }: Context) {
  const user = await getSessionUser(request);
  if (!user) return unauthorized();

  const id = parseId((await params).id);
  if (!id) return fail("项目 ID 无效");

  const body = (await request.json().catch(() => null)) as
    | {
        title?: unknown;
        coverUrl?: unknown;
        status?: unknown;
        currentStep?: unknown;
        meta?: unknown;
      }
    | null;
  if (!body) return fail("请求体格式错误");

  const patch: Partial<typeof projects.$inferInsert> = { updateTime: new Date() };

  if (typeof body.title === "string") patch.title = body.title.trim().slice(0, 255);
  if (typeof body.coverUrl === "string") patch.coverUrl = body.coverUrl.trim();
  if (typeof body.status === "string" && body.status.trim()) patch.status = body.status.trim();
  if (typeof body.currentStep === "number" && Number.isFinite(body.currentStep)) {
    patch.currentStep = Math.max(0, Math.trunc(body.currentStep));
  }
  if (body.meta && typeof body.meta === "object" && !Array.isArray(body.meta)) {
    patch.meta = body.meta;
  }

  const [updated] = await db
    .update(projects)
    .set(patch)
    .where(
      and(
        eq(projects.id, id),
        eq(projects.externalUserId, String(user.id)),
        isNull(projects.deletedAt),
      ),
    )
    .returning();

  if (!updated) return fail("项目不存在", 404);

  return ok(updated);
}

export async function DELETE(request: Request, { params }: Context) {
  const user = await getSessionUser(request);
  if (!user) return unauthorized();

  const id = parseId((await params).id);
  if (!id) return fail("项目 ID 无效");

  const [deleted] = await db
    .update(projects)
    .set({ deletedAt: new Date(), updateTime: new Date() })
    .where(
      and(
        eq(projects.id, id),
        eq(projects.externalUserId, String(user.id)),
        isNull(projects.deletedAt),
      ),
    )
    .returning({ id: projects.id });

  if (!deleted) return fail("项目不存在", 404);

  return ok({ id: deleted.id });
}
