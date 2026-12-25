import { getSessionUser, unauthorized } from "@/server/auth";
import { findUserById, publicUser, redeemCard } from "@/server/user-store";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const body = (await request.json().catch(() => null)) as { code?: string } | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  try {
    const result = await redeemCard(session.id, body.code ?? "");
    const row = await findUserById(session.id);
    return Response.json({
      code: 0,
      message: "ok",
      data: {
        points: result.points,
        user_points: result.balance,
        user: row ? publicUser(row) : null,
      },
    });
  } catch (cause) {
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "兑换失败" },
      { status: 400 },
    );
  }
}
