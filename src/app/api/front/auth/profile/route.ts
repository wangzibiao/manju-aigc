import { getSessionUser, unauthorized } from "@/server/auth";
import { findUserById, publicUser, updateUserNickname } from "@/server/user-store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const row = await findUserById(session.id);
  if (!row) return unauthorized();
  return Response.json({ code: 0, message: "ok", data: publicUser(row) });
}

export async function POST(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const body = (await request.json().catch(() => null)) as { nickname?: string } | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const row = await updateUserNickname(session.id, body.nickname ?? "");
  if (!row) return unauthorized();
  return Response.json({ code: 0, message: "ok", data: publicUser(row) });
}
