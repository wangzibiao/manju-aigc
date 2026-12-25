import {
  createSettlement,
  listSettlements,
  markSettlementPaid,
  pendingCommissionSummary,
  settlementAgentOptions,
} from "@/server/settlements";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "agents:settle");
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  const [data, agents, pending] = await Promise.all([
    listSettlements({
      page: Math.max(1, Number(url.searchParams.get("page")) || 1),
      pageSize: Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 20)),
      status: (url.searchParams.get("status") ?? "all").trim(),
    }),
    settlementAgentOptions(),
    pendingCommissionSummary(),
  ]);

  return Response.json({ code: 0, message: "ok", data: { ...data, agents, pending } });
}

export async function POST(request: Request) {
  const session = await requirePermission(request, "agents:settle");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  try {
    const data = await createSettlement(String(session.id), {
      agentId: String(body.agentId ?? "").trim(),
      periodStart: new Date(String(body.periodStart ?? "")),
      periodEnd: new Date(String(body.periodEnd ?? "")),
      remark: typeof body.remark === "string" ? body.remark : "",
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "生成结算单失败");
  }
}

export async function PATCH(request: Request) {
  const session = await requirePermission(request, "agents:settle");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) return fail("结算单 ID 错误");

  try {
    const data = await markSettlementPaid(String(session.id), id);
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "结算单操作失败");
  }
}
