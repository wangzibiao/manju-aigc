import { recordAudit } from "@/server/audit";
import { requirePermission, scopedAgentId } from "@/server/rbac";
import { handleRetryRequest } from "@/server/task-retry";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  const session = await requirePermission(request, "tasks:manage");
  if (session instanceof Response) return session;

  const { id } = await params;
  const requestId = Number(id);
  if (!Number.isInteger(requestId) || requestId <= 0) {
    return Response.json({ code: 400, message: "登记 ID 不合法" }, { status: 400 });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const status = String(body.status ?? "");
  if (status !== "done" && status !== "cancelled") {
    return Response.json({ code: 400, message: "状态仅支持 done / cancelled" }, { status: 400 });
  }

  try {
    const data = await handleRetryRequest(requestId, {
      status,
      remark: typeof body.remark === "string" ? body.remark.slice(0, 500) : "",
      handledBy: String(session.id),
      agentId: scopedAgentId(session),
    });

    await recordAudit({
      adminId: String(session.id),
      action: "task.retry_handle",
      targetType: "parse_task",
      targetId: String(data.taskId),
      after: { status, remark: data.remark },
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
    });

    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "处理重试登记失败" },
      { status: 400 },
    );
  }
}
