import { createCoupon, deleteCoupon, listCoupons, updateCoupon } from "@/server/coupons";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "trade:config");
  if (session instanceof Response) return session;

  const data = await listCoupons();
  return Response.json({ code: 0, message: "ok", data });
}

export async function POST(request: Request) {
  const session = await requirePermission(request, "trade:config");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  try {
    const data = await createCoupon(String(session.id), body);
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "创建优惠券失败");
  }
}

export async function PATCH(request: Request) {
  const session = await requirePermission(request, "trade:config");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) return fail("优惠券 ID 错误");

  try {
    const data = await updateCoupon(String(session.id), id, body);
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "更新优惠券失败");
  }
}

export async function DELETE(request: Request) {
  const session = await requirePermission(request, "trade:config");
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  const id = Number(url.searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return fail("优惠券 ID 错误");

  try {
    await deleteCoupon(String(session.id), id);
    return Response.json({ code: 0, message: "ok", data: null });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "删除优惠券失败");
  }
}
