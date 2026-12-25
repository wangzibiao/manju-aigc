import { listRedemptions, reviewRedemption } from "@/server/coupons";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "trade:config");
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  const data = await listRedemptions({
    page: Math.max(1, Number(url.searchParams.get("page")) || 1),
    pageSize: Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 20)),
    couponId: Number(url.searchParams.get("couponId")) || undefined,
    status: (url.searchParams.get("status") ?? "").trim(),
    keyword: (url.searchParams.get("keyword") ?? "").trim(),
  });

  return Response.json({ code: 0, message: "ok", data });
}

export async function PATCH(request: Request) {
  const session = await requirePermission(request, "trade:config");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) return fail("核销记录 ID 错误");

  try {
    const data = await reviewRedemption(String(session.id), {
      id,
      status: String(body.status ?? ""),
      remark: typeof body.remark === "string" ? body.remark : "",
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "核销操作失败");
  }
}
