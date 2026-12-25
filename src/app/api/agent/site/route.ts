import { getAgentSite, resolveAgentByUsername, updateAgentSite } from "@/server/agents";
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

  const data = await getAgentSite(session.agent.agentId);
  return Response.json({ code: 0, message: "ok", data });
}

export async function POST(request: Request) {
  const session = await currentAgent(request);
  if ("error" in session) return session.error;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const text = (key: string) => (typeof body[key] === "string" ? (body[key] as string) : "");

  const data = await updateAgentSite(session.agent.agentId, {
    brandName: text("brand_name"),
    logoText: text("logo_text"),
    logoUrl: text("logo_url"),
    browserTitle: text("browser_title"),
    faviconUrl: text("favicon_url"),
    brandSubtitle: text("brand_subtitle"),
    footerName: text("footer_name"),
    serviceWechat: text("customer_service_wechat"),
    serviceQrcode: text("customer_service_qrcode"),
  });
  return Response.json({ code: 0, message: "ok", data });
}
