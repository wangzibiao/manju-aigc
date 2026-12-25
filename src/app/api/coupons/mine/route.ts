import { getSessionUser } from "@/server/auth";
import { listUserRedemptions } from "@/server/coupons";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getSessionUser(request);
  if (!user) {
    return Response.json({ code: 401, message: "请先登录" }, { status: 401 });
  }

  const data = await listUserRedemptions(user.id);
  return Response.json({ code: 0, message: "ok", data });
}
