import { sql } from "drizzle-orm";

import {
  normalizeAdminRole,
  permissionsForRole,
  type AdminRole,
  type Permission,
} from "@/lib/permissions";
import { getAdminUser, unauthorized, type SessionAdmin } from "@/server/auth";
import { agentProfiles, db } from "@/server/db";

export type AdminSession = SessionAdmin & {
  role: AdminRole;
  permissions: Permission[];
};

/** 代理角色未绑定 agent_id 时，按用户名回查本地代理档案。 */
async function resolveAgentId(admin: SessionAdmin): Promise<number> {
  if (admin.agent_id > 0) return admin.agent_id;
  const username = admin.username.trim().toLowerCase();
  if (!username) return 0;

  const rows = await db
    .select({ agentId: agentProfiles.agentId })
    .from(agentProfiles)
    .where(sql`lower(${agentProfiles.username}) = ${username}`)
    .limit(1);

  return Number(rows[0]?.agentId ?? 0) || 0;
}

/** 代理角色返回其绑定代理 ID，其他角色返回 null（不受代理范围限制）。 */
export function scopedAgentId(session: AdminSession): number | null {
  return session.role === "agent" ? session.agent_id : null;
}

export async function resolveAdminSession(admin: SessionAdmin): Promise<AdminSession> {
  const role = normalizeAdminRole(admin.role);

  if (role === "super_admin") {
    return { ...admin, agent_id: 0, role, permissions: permissionsForRole(role) };
  }

  let agentId = admin.agent_id;
  if (role === "agent" && agentId <= 0) {
    agentId = await resolveAgentId(admin).catch(() => 0);
  }

  return {
    ...admin,
    agent_id: agentId,
    role,
    permissions: permissionsForRole(role),
  };
}

export async function getAdminSession(request: Request): Promise<AdminSession | null> {
  const admin = await getAdminUser(request);
  if (!admin) return null;
  return resolveAdminSession(admin);
}

export async function requirePermission(
  request: Request,
  permission: Permission,
): Promise<AdminSession | Response> {
  return requireAnyPermission(request, [permission]);
}

export async function requireAnyPermission(
  request: Request,
  permissions: Permission[],
): Promise<AdminSession | Response> {
  const session = await getAdminSession(request);
  if (!session) return unauthorized();
  if (!permissions.some((permission) => session.permissions.includes(permission))) {
    return Response.json({ code: 403, message: "无权限执行此操作" }, { status: 403 });
  }
  return session;
}
