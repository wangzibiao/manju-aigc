import { getSessionUser } from "@/server/auth";
import { createTicket, listUserTickets } from "@/server/tickets";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

export async function GET(request: Request) {
  const user = await getSessionUser(request);
  if (!user) return fail("请先登录", 401);

  const url = new URL(request.url);
  const data = await listUserTickets(user.id, {
    page: Math.max(1, Number(url.searchParams.get("page")) || 1),
    pageSize: Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 20)),
  });

  return Response.json({ code: 0, message: "ok", data });
}

export async function POST(request: Request) {
  const user = await getSessionUser(request);
  if (!user) return fail("请先登录", 401);

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  try {
    const data = await createTicket(user.id, user.nickname || user.username || `用户${user.id}`, body);
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "提交工单失败");
  }
}
