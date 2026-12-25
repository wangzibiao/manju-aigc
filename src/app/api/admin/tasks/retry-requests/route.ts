import { recordAudit } from "@/server/audit";
import { requirePermission, scopedAgentId } from "@/server/rbac";
import {
  countPendingRetryRequests,
  createRetryRequest,
  listRetryRequests,
} from "@/server/task-retry";

export const dynamic = "force-dynamic";

function ok<T>(data: T): Response {
  return Response.json({ code: 0, message: "ok", data });
}

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "tasks:view");
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  const agentId = scopedAgentId(session);
  const status = (url.searchParams.get("status") ?? "").trim();

  try {
    const data = await listRetryRequests({
      status: ["pending", "done", "cancelled"].includes(status) ? status : "",
      page: Math.max(1, Number(url.searchParams.get("page") ?? 1) || 1),
      pageSize: Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 20) || 20)),
      agentId,
    });
    const pending = await countPendingRetryRequests(agentId);
    return ok({ ...data, pending });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "加载重试登记失败", 500);
  }
}

export async function POST(request: Request) {
  const session = await requirePermission(request, "tasks:manage");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  const taskId = Number(body.taskId);
  if (!Number.isInteger(taskId) || taskId <= 0) return fail("任务 ID 不合法");

  try {
    const data = await createRetryRequest({
      taskId,
      platform: typeof body.platform === "string" ? body.platform.slice(0, 32) : "",
      taskType: typeof body.taskType === "string" ? body.taskType.slice(0, 32) : "",
      sourceUrl: typeof body.sourceUrl === "string" ? body.sourceUrl.slice(0, 1000) : "",
      errorMessage: typeof body.errorMessage === "string" ? body.errorMessage.slice(0, 2000) : "",
      remark: typeof body.remark === "string" ? body.remark.slice(0, 500) : "",
      requestedBy: String(session.id),
      agentId: scopedAgentId(session) ?? 0,
    });

    if (!data.duplicated) {
      await recordAudit({
        adminId: String(session.id),
        action: "task.retry_request",
        targetType: "parse_task",
        targetId: String(taskId),
        after: { platform: data.item.platform, remark: data.item.remark },
        ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
      });
    }

    return ok(data);
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "登记重试失败");
  }
}
