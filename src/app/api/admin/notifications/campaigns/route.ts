import {
  listCampaigns,
  previewCampaign,
  sendCampaign,
} from "@/server/notification-campaigns";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "users:manage");
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  const data = await listCampaigns({
    page: Math.max(1, Number(url.searchParams.get("page")) || 1),
    pageSize: Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 20)),
  });

  return Response.json({ code: 0, message: "ok", data });
}

export async function POST(request: Request) {
  const session = await requirePermission(request, "users:manage");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  const action = String(body.action ?? "send");
  if (action === "preview") {
    try {
      const data = await previewCampaign(request, body);
      return Response.json({ code: 0, message: "ok", data });
    } catch (cause) {
      return fail(cause instanceof Error ? cause.message : "预览失败");
    }
  }

  if (action !== "send") return fail("不支持的操作");

  try {
    const data = await sendCampaign(request, String(session.id), body);
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "发送失败");
  }
}
