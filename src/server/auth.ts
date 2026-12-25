import { findAdminByToken } from "@/server/admin-auth";
import { findUserByToken } from "@/server/user-store";

export type SessionUser = {
  id: number;
  username: string;
  nickname: string;
  agent_id: number;
};

export type SessionAdmin = {
  id: number;
  username: string;
  nickname: string;
  role: string;
  agent_id: number;
};

/** 用浏览器传来的 X-User-Token 校验本地会话。 */
export async function getSessionUser(request: Request): Promise<SessionUser | null> {
  const token = request.headers.get("x-user-token")?.trim();
  if (!token) return null;

  const row = await findUserByToken(token).catch(() => null);
  if (!row) return null;

  return {
    id: row.id,
    username: row.username,
    nickname: row.nickname,
    agent_id: row.agentId,
  };
}

/** 用 Authorization: Bearer <token> 校验本地管理员会话。 */
export async function getAdminUser(request: Request): Promise<SessionAdmin | null> {
  const header = request.headers.get("authorization")?.trim() ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;
  return findAdminByToken(token).catch(() => null);
}

export function unauthorized(): Response {
  return Response.json({ code: 401, message: "请先登录" }, { status: 401 });
}

export function forbidden(message = "无权限执行此操作"): Response {
  return Response.json({ code: 403, message }, { status: 403 });
}
