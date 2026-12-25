import { getSessionUser } from "@/server/auth";
import { claimCoupon } from "@/server/coupons";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

export async function POST(request: Request) {
  const user = await getSessionUser(request);
  if (!user) return fail("请先登录", 401);

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const couponId = Number(body?.couponId);
  if (!Number.isInteger(couponId) || couponId <= 0) return fail("优惠券 ID 错误");

  try {
    const data = await claimCoupon(user.id, couponId);
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "领取失败");
  }
}
