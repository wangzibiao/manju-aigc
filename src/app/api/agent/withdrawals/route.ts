import {
  createAgentWithdrawal,
  listAgentWithdrawals,
  resolveAgentByUsername,
} from "@/server/agents";
import { getSessionUser } from "@/server/auth";

export const dynamic = "force-dynamic";

async function currentAgent(request: Request) {
  const user = await getSessionUser(request);
  if (!user) return { error: Response.json({ code: 401, message: "请先登录" }, { status: 401 }) } as const;
  const agent = await resolveAgentByUsername(user.username);
  if (!agent) {
    return {
      error: Response.json(
        { code: 403, message: "当前账号不是代理，或代理档案尚未同步，请联系管理员" },
        { status: 403 },
      ),
    } as const;
  }
  return { user, agent } as const;
}

export async function GET(request: Request) {
  const session = await currentAgent(request);
  if ("error" in session) return session.error;

  const list = await listAgentWithdrawals(session.agent.agentId);
  return Response.json({
    code: 0,
    message: "ok",
    data: { list, total: list.length, page: 1, total_pages: 1 },
  });
}

export async function POST(request: Request) {
  const session = await currentAgent(request);
  if ("error" in session) return session.error;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const amount = Number(body.amount ?? body.amountCents ?? 0);
  if (!Number.isFinite(amount) || amount <= 0) {
    return Response.json({ code: 400, message: "提现金额必须大于 0" }, { status: 400 });
  }

  try {
    const data = await createAgentWithdrawal(session.agent.agentId, {
      amountCents: Math.round(amount),
      channel: String(body.channel ?? ""),
      account: String(body.account ?? ""),
      remark: typeof body.remark === "string" ? body.remark : "",
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "提现申请失败" },
      { status: 400 },
    );
  }
}
