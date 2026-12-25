import { desc, eq } from "drizzle-orm";

import { ADMIN_ROLES, isAdminRole } from "@/lib/permissions";
import { recordAudit } from "@/server/audit";
import { adminAccounts, db } from "@/server/db";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

function ok<T>(data: T): Response {
  return Response.json({ code: 0, message: "ok", data });
}

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

function serialize(row: typeof adminAccounts.$inferSelect) {
  return {
    id: row.id,
    admin_id: row.adminId,
    username: row.username,
    role: row.role,
    create_time: row.createTime.toISOString(),
    update_time: row.updateTime.toISOString(),
  };
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "admins:manage");
  if (session instanceof Response) return session;

  const rows = await db.select().from(adminAccounts).orderBy(desc(adminAccounts.updateTime));
  return ok(rows.map(serialize));
}

export async function PATCH(request: Request) {
  const session = await requirePermission(request, "admins:manage");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  const adminId = Number(body.admin_id);
  if (!Number.isInteger(adminId) || adminId <= 0) return fail("管理员 ID 不合法");

  const role = body.role;
  if (!isAdminRole(role) || !ADMIN_ROLES.includes(role)) return fail("角色不合法");

  if (adminId === session.id) return fail("不能在角色页修改当前登录账号的角色");

  const username = typeof body.username === "string" ? body.username.trim().slice(0, 128) : "";

  const existing = await db
    .select()
    .from(adminAccounts)
    .where(eq(adminAccounts.adminId, String(adminId)))
    .limit(1);

  await db
    .insert(adminAccounts)
    .values({ adminId: String(adminId), username, role })
    .onConflictDoUpdate({
      target: adminAccounts.adminId,
      set: { username, role, updateTime: new Date() },
    });

  await recordAudit({
    adminId: String(session.id),
    action: "admin_role_update",
    targetType: "admin_account",
    targetId: String(adminId),
    before: existing[0] ? { role: existing[0].role, username: existing[0].username } : null,
    after: { role, username },
    ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
  });

  return ok({ admin_id: String(adminId), role });
}
