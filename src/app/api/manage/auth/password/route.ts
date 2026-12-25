import { changeAdminPassword } from "@/server/admin-auth";
import { getAdminUser, unauthorized } from "@/server/auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const admin = await getAdminUser(request);
  if (!admin) return unauthorized();

  const body = (await request.json().catch(() => null)) as
    | { old_password?: string; new_password?: string }
    | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  try {
    await changeAdminPassword(admin.id, body.old_password ?? "", body.new_password ?? "");
    return Response.json({ code: 0, message: "ok", data: null });
  } catch (cause) {
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "修改密码失败" },
      { status: 400 },
    );
  }
}
