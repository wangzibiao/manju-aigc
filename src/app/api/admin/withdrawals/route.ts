import { listWithdrawals, reviewWithdrawal } from "@/server/settlements";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "agents:settle");
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  const data = await listWithdrawals({
    page: Math.max(1, Number(url.searchParams.get("page")) || 1),
    pageSize: Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 20)),
    status: (url.searchParams.get("status") ?? "all").trim(),
  });

  return Response.json({ code: 0, message: "ok", data });
}

export async function PATCH(request: Request) {
  const session = await requirePermission(request, "agents:settle");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) return fail("提现申请 ID 错误");

  try {
    const data = await reviewWithdrawal(String(session.id), {
      id,
      action: String(body.action ?? ""),
      remark: typeof body.remark === "string" ? body.remark : "",
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "提现审核失败");
  }
}
