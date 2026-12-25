import { listAgentTree, updateAgentRelation } from "@/server/agents";
import { requirePermission, scopedAgentId } from "@/server/rbac";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "agents:view");
  if (session instanceof Response) return session;

  const agentScope = scopedAgentId(session);
  if (agentScope !== null && agentScope <= 0) {
    return fail("当前代理账号未绑定代理档案，请联系管理员同步代理数据", 403);
  }
  const data = await listAgentTree(request, { scopedAgentId: agentScope ?? 0 });
  return Response.json({ code: 0, message: "ok", data });
}

export async function PATCH(request: Request) {
  const session = await requirePermission(request, "agents:manage");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  const agentId = String(body.agentId ?? "").trim();
  if (!agentId) return fail("代理 ID 错误");

  const parentAgentId = String(body.parentAgentId ?? "").trim();
  const subRate = Number(body.subRate ?? 0);
  if (!Number.isFinite(subRate) || subRate < 0 || subRate > 100) {
    return fail("二级分佣比例需在 0-100 之间");
  }

  const agentScope = scopedAgentId(session);
  if (agentScope !== null && agentScope <= 0) {
    return fail("当前代理账号未绑定代理档案，请联系管理员同步代理数据", 403);
  }

  if (agentScope !== null && agentId === String(agentScope)) {
    return fail("不能调整自己的代理层级", 403);
  }

  try {
    const data = await updateAgentRelation(
      request,
      String(session.id),
      { agentId, parentAgentId, subRate },
      agentScope !== null ? { scopeParentAgentId: String(agentScope) } : {},
    );
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "保存代理层级失败");
  }
}
