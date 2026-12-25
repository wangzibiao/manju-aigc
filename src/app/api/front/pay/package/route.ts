import { getSessionUser, unauthorized } from "@/server/auth";
import { createPackageOrder } from "@/server/payments";
import { findUserById } from "@/server/user-store";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const body = (await request.json().catch(() => null)) as
    | { package_id?: number; channel?: string }
    | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const user = await findUserById(session.id);
  if (!user) return unauthorized();

  try {
    const data = await createPackageOrder(user, Number(body.package_id), body.channel ?? "wechat");
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "下单失败" },
      { status: 400 },
    );
  }
}
