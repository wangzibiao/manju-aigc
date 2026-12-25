import { forbidden } from "@/server/auth";
import { remoteAdminRequest } from "@/server/remote-admin";
import { requirePermission, scopedAgentId } from "@/server/rbac";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function pickList(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object");
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["list", "items", "records"]) {
      if (Array.isArray(record[key])) {
        return (record[key] as unknown[]).filter(
          (item): item is Record<string, unknown> => Boolean(item) && typeof item === "object",
        );
      }
    }
  }
  return [];
}

async function safe<T>(path: string, request: Request): Promise<{ value: T | null; error: string }> {
  try {
    return { value: await remoteAdminRequest<T>(request, path), error: "" };
  } catch (error) {
    return { value: null, error: error instanceof Error ? error.message : "源站请求失败" };
  }
}

export async function GET(request: Request, { params }: Params) {
  const session = await requirePermission(request, "users:view");
  if (session instanceof Response) return session;

  const { id } = await params;
  const userId = Number(id);
  if (!Number.isInteger(userId) || userId <= 0) {
    return Response.json({ code: 400, message: "用户 ID 不合法" }, { status: 400 });
  }

  const agentScope = scopedAgentId(session);
  const user = await safe<Record<string, unknown>>(`/admin/users/${userId}`, request);

  if (agentScope !== null) {
    if (agentScope <= 0) return forbidden("当前代理账号未绑定代理档案，请联系管理员同步代理数据");
    const ownerAgentId = Number(user.value?.agent_id ?? 0);
    if (!user.value || ownerAgentId !== agentScope) return forbidden("无权查看该用户");
  }

  const [points, orders] = await Promise.all([
    safe<unknown>(`/admin/users/${userId}/point-logs`, request),
    safe<unknown>(`/admin/users/${userId}/orders`, request),
  ]);

  const errors = [user.error && `资料：${user.error}`, points.error && `流水：${points.error}`, orders.error && `订单：${orders.error}`]
    .filter((item): item is string => Boolean(item));

  return Response.json({
    code: 0,
    message: "ok",
    data: {
      user: user.value,
      pointLogs: pickList(points.value),
      orders: pickList(orders.value),
      errors,
    },
  });
}
