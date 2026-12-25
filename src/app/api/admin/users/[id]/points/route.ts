import { recordAudit } from "@/server/audit";
import { forbidden } from "@/server/auth";
import { remoteAdminRequest } from "@/server/remote-admin";
import { requirePermission, scopedAgentId } from "@/server/rbac";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

async function readPoints(request: Request, userId: number): Promise<number | null> {
  try {
    const user = await remoteAdminRequest<Record<string, unknown>>(request, `/admin/users/${userId}`);
    const value = Number(user?.points);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

export async function POST(request: Request, { params }: Params) {
  const session = await requirePermission(request, "users:points");
  if (session instanceof Response) return session;

  const { id } = await params;
  const userId = Number(id);
  if (!Number.isInteger(userId) || userId <= 0) return fail("用户 ID 不合法");

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  const points = Number(body.points);
  if (!Number.isInteger(points) || points === 0) return fail("调整点数必须是非零整数");
  if (Math.abs(points) > 1_000_000) return fail("单次调整点数过大");

  const remark = typeof body.remark === "string" ? body.remark.trim().slice(0, 200) : "";
  if (!remark) return fail("请填写调整原因");

  const agentScope = scopedAgentId(session);
  if (agentScope !== null && agentScope <= 0) {
    return forbidden("当前代理账号未绑定代理档案，请联系管理员同步代理数据");
  }

  let profile: Record<string, unknown> | null = null;
  try {
    profile = await remoteAdminRequest<Record<string, unknown>>(request, `/admin/users/${userId}`);
  } catch {
    profile = null;
  }

  if (agentScope !== null && Number(profile?.agent_id ?? 0) !== agentScope) {
    return forbidden("无权调整该用户点数");
  }

  const beforePointsRaw = Number(profile?.points);
  const beforePoints = Number.isFinite(beforePointsRaw) ? beforePointsRaw : null;

  let data: unknown;
  try {
    data = await remoteAdminRequest<unknown>(request, `/admin/users/${userId}/points`, {
      method: "POST",
      body: { points, remark },
    });
  } catch (error) {
    return fail(error instanceof Error ? error.message : "调点失败", 502);
  }

  const afterPoints = await readPoints(request, userId);

  await recordAudit({
    adminId: String(session.id),
    action: "user_points_adjust",
    targetType: "user",
    targetId: String(userId),
    before: { points: beforePoints },
    after: { points: afterPoints, delta: points, remark },
    ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
  });

  return Response.json({
    code: 0,
    message: "ok",
    data: { result: data, beforePoints, afterPoints },
  });
}
