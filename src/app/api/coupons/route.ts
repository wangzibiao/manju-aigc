import { getSessionUser } from "@/server/auth";
import { publicCoupons } from "@/server/coupons";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getSessionUser(request);
  try {
    const data = await publicCoupons(user?.id ?? null);
    return Response.json({ code: 0, message: "ok", data });
  } catch {
    return Response.json({ code: 502, message: "优惠券加载失败" }, { status: 502 });
  }
}
