import { listAgentCommissions, resolveAgentByUsername } from "@/server/agents";
import { getSessionUser } from "@/server/auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getSessionUser(request);
  if (!user) return Response.json({ code: 401, message: "请先登录" }, { status: 401 });

  const agent = await resolveAgentByUsername(user.username);
  if (!agent) {
    return Response.json(
      { code: 403, message: "当前账号不是代理，或代理档案尚未同步，请联系管理员" },
      { status: 403 },
    );
  }

  const url = new URL(request.url);
  const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 20));
  const status = (url.searchParams.get("status") ?? "").trim();

  const result = await listAgentCommissions(agent.agentId, { page, pageSize: limit, status });
  const totalPages = Math.max(1, Math.ceil(result.total / limit));

  return Response.json({
    code: 0,
    message: "ok",
    data: { ...result, total_pages: totalPages },
  });
}
