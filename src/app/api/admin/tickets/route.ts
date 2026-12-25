import {
  assignTicket,
  getTicketDetail,
  listAdminTickets,
  replyTicket,
  setTicketStatus,
} from "@/server/tickets";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "tickets:view");
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  const detailId = Number(url.searchParams.get("id"));

  if (detailId > 0) {
    try {
      const data = await getTicketDetail(detailId, { admin: true });
      return Response.json({ code: 0, message: "ok", data });
    } catch (cause) {
      return fail(cause instanceof Error ? cause.message : "工单加载失败", 404);
    }
  }

  const data = await listAdminTickets({
    page: Math.max(1, Number(url.searchParams.get("page")) || 1),
    pageSize: Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 20)),
    status: (url.searchParams.get("status") ?? "").trim(),
    keyword: (url.searchParams.get("keyword") ?? "").trim(),
    assignedAdminId: url.searchParams.get("mine") === "1" ? String(session.id) : "",
    overdueOnly: url.searchParams.get("overdue") === "1",
  });

  return Response.json({ code: 0, message: "ok", data });
}

export async function PATCH(request: Request) {
  const session = await requirePermission(request, "tickets:manage");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  const ticketId = Number(body.ticketId);
  if (!Number.isInteger(ticketId) || ticketId <= 0) return fail("工单 ID 错误");

  const action = String(body.action ?? "");
  const adminName = session.nickname || session.username || `管理员${session.id}`;

  try {
    if (action === "reply") {
      const data = await replyTicket({
        ticketId,
        senderType: "admin",
        senderId: String(session.id),
        senderName: adminName,
        content: String(body.content ?? ""),
      });
      return Response.json({ code: 0, message: "ok", data });
    }

    if (action === "assign") {
      const assigneeId = String(body.assigneeId ?? session.id);
      const assigneeName = String(body.assigneeName ?? adminName);
      const data = await assignTicket(String(session.id), adminName, {
        ticketId,
        assigneeId,
        assigneeName,
      });
      return Response.json({ code: 0, message: "ok", data });
    }

    if (action === "status") {
      const status = String(body.status ?? "");
      if (!["open", "pending", "resolved", "closed"].includes(status)) {
        return fail("工单状态不合法");
      }
      const data = await setTicketStatus(String(session.id), {
        ticketId,
        status: status as "open" | "pending" | "resolved" | "closed",
      });
      return Response.json({ code: 0, message: "ok", data });
    }

    return fail("不支持的操作");
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "工单操作失败");
  }
}
