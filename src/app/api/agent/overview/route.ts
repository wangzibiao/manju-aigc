import { getSessionUser } from "@/server/auth";
import { getAgentCenterOverview, resolveAgentByUsername } from "@/server/agents";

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

  const data = await getAgentCenterOverview(agent.agentId);
  return Response.json({ code: 0, message: "ok", data });
}
