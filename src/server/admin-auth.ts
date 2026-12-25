import { and, eq, gt, isNull, sql } from "drizzle-orm";

import { db } from "@/server/db";
import { adminAccounts, adminSessions } from "@/server/db/schema";
import { normalizeAdminRole, type AdminRole } from "@/lib/permissions";
import { createSessionToken, hashPassword, normalizeUsername, verifyPassword } from "@/server/password";
import { assertLoginAllowed, recordLoginFailure, recordLoginSuccess } from "@/server/rate-limit";
import type { SessionAdmin } from "@/server/auth";

export type AdminRow = typeof adminAccounts.$inferSelect;

const ADMIN_SESSION_DAYS = 7;

export function sessionAdminFromRow(row: AdminRow): SessionAdmin {
  return {
    id: row.id,
    username: row.username,
    nickname: row.username,
    role: normalizeAdminRole(row.role) satisfies AdminRole,
    agent_id: row.agentId,
  };
}

export async function loginAdmin(input: {
  username: string;
  password: string;
  ip?: string;
  userAgent?: string;
}): Promise<{ token: string; admin: SessionAdmin }> {
  const username = normalizeUsername(input.username);
  if (!username) throw new Error("请输入管理员账号");

  const ip = input.ip ?? "";
  assertLoginAllowed("admin", username, ip);

  const rows = await db
    .select()
    .from(adminAccounts)
    .where(
      and(
        sql`lower(${adminAccounts.username}) = ${username}`,
        sql`${adminAccounts.passwordHash} <> ''`,
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row || !row.passwordHash) {
    recordLoginFailure("admin", username, ip);
    throw new Error("账号或密码错误");
  }
  if (row.status !== 1) throw new Error("账号已被禁用");

  const valid = await verifyPassword(input.password, row.passwordHash);
  if (!valid) {
    recordLoginFailure("admin", username, ip);
    throw new Error("账号或密码错误");
  }
  recordLoginSuccess("admin", username);

  const now = new Date();
  const token = createSessionToken();
  const expiresAt = new Date(now.getTime() + ADMIN_SESSION_DAYS * 24 * 60 * 60 * 1000);

  await db.insert(adminSessions).values({
    token,
    adminId: String(row.id),
    expiresAt,
    ip: (input.ip ?? "").slice(0, 64),
    userAgent: (input.userAgent ?? "").slice(0, 500),
  });
  await db
    .update(adminAccounts)
    .set({ lastLoginAt: now, updateTime: now })
    .where(eq(adminAccounts.id, row.id));

  return { token, admin: sessionAdminFromRow(row) };
}

export async function findAdminByToken(token: string): Promise<SessionAdmin | null> {
  const value = token.trim();
  if (!value) return null;

  const rows = await db
    .select({ account: adminAccounts })
    .from(adminSessions)
    .innerJoin(
      adminAccounts,
      eq(sql`${adminAccounts.id}::text`, adminSessions.adminId),
    )
    .where(
      and(
        eq(adminSessions.token, value),
        isNull(adminSessions.revokedAt),
        gt(adminSessions.expiresAt, new Date()),
        eq(adminAccounts.status, 1),
      ),
    )
    .limit(1);

  const row = rows[0]?.account;
  return row ? sessionAdminFromRow(row) : null;
}

export async function revokeAdminSession(token: string): Promise<void> {
  const value = token.trim();
  if (!value) return;
  await db
    .update(adminSessions)
    .set({ revokedAt: new Date() })
    .where(eq(adminSessions.token, value));
}

export async function changeAdminPassword(
  adminId: number,
  oldPassword: string,
  newPassword: string,
): Promise<void> {
  if (newPassword.length < 6) throw new Error("新密码至少 6 位");
  const rows = await db.select().from(adminAccounts).where(eq(adminAccounts.id, adminId)).limit(1);
  const row = rows[0];
  if (!row) throw new Error("管理员不存在");

  const valid = await verifyPassword(oldPassword, row.passwordHash);
  if (!valid) throw new Error("原密码错误");

  const passwordHash = await hashPassword(newPassword);
  await db
    .update(adminAccounts)
    .set({ passwordHash, updateTime: new Date() })
    .where(eq(adminAccounts.id, adminId));
}

export async function ensureAdminAccount(input: {
  username: string;
  password: string;
  role?: AdminRole;
  agentId?: number;
}): Promise<AdminRow> {
  const username = normalizeUsername(input.username);
  if (!username) throw new Error("管理员账号不能为空");
  if (input.password.length < 6) throw new Error("管理员密码至少 6 位");

  const passwordHash = await hashPassword(input.password);
  const role = input.role ?? "super_admin";
  const agentId = Math.max(0, Math.round(input.agentId ?? 0));

  const [row] = await db
    .insert(adminAccounts)
    .values({
      adminId: username,
      username,
      passwordHash,
      role,
      agentId,
      status: 1,
    })
    .onConflictDoUpdate({
      target: adminAccounts.adminId,
      set: { passwordHash, role, agentId, status: 1, updateTime: new Date() },
    })
    .returning();

  if (!row) throw new Error("创建管理员失败");
  return row;
}
