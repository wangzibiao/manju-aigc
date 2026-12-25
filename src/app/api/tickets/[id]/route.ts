import { getSessionUser } from "@/server/auth";
import { closeTicketByUser, getTicketDetail, replyTicket } from "@/server/tickets";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser(request);
  if (!user) return fail("请先登录", 401);

  const { id } = await context.params;
  const ticketId = Number(id);
  if (!Number.isInteger(ticketId) || ticketId <= 0) return fail("工单 ID 错误");

  try {
    const data = await getTicketDetail(ticketId, { userId: user.id });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "工单加载失败", 404);
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser(request);
  if (!user) return fail("请先登录", 401);

  const { id } = await context.params;
  const ticketId = Number(id);
  if (!Number.isInteger(ticketId) || ticketId <= 0) return fail("工单 ID 错误");

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  try {
    const data = await replyTicket({
      ticketId,
      senderType: "user",
      senderId: String(user.id),
      senderName: user.nickname || user.username || `用户${user.id}`,
      content: String(body.content ?? ""),
      userId: user.id,
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "回复失败");
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser(request);
  if (!user) return fail("请先登录", 401);

  const { id } = await context.params;
  const ticketId = Number(id);
  if (!Number.isInteger(ticketId) || ticketId <= 0) return fail("工单 ID 错误");

  try {
    const data = await closeTicketByUser(user.id, ticketId);
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "关闭工单失败");
  }
}
