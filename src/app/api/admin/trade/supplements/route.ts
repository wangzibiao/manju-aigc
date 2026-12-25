import { createOrderSupplement, listOrderSupplements } from "@/server/trade-orders";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "trade:view");
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  const data = await listOrderSupplements({
    page: Math.max(1, Number(url.searchParams.get("page")) || 1),
    pageSize: Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 20)),
    orderNo: url.searchParams.get("orderNo") ?? "",
    userId: url.searchParams.get("userId") ?? "",
  });

  return Response.json({ code: 0, message: "ok", data });
}

export async function POST(request: Request) {
  const session = await requirePermission(request, "trade:manage");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  try {
    const data = await createOrderSupplement(request, String(session.id), {
      orderNo: String(body.orderNo ?? ""),
      userId: Number(body.userId),
      agentId: typeof body.agentId === "string" ? body.agentId : "",
      points: Number(body.points),
      amountCents: Number(body.amountCents ?? 0),
      reason: typeof body.reason === "string" ? body.reason : "",
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "补单失败");
  }
}
