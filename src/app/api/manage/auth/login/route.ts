import { loginAdmin } from "@/server/admin-auth";
import { RateLimitError } from "@/server/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as
    | { username?: string; password?: string }
    | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  try {
    const { token, admin } = await loginAdmin({
      username: body.username ?? "",
      password: body.password ?? "",
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
      userAgent: request.headers.get("user-agent") ?? "",
    });
    return Response.json({
      code: 0,
      message: "ok",
      data: { token, admin: { ...admin, status: 1 } },
    });
  } catch (cause) {
    if (cause instanceof RateLimitError) {
      return Response.json(
        { code: 429, message: cause.message },
        { status: 429, headers: { "Retry-After": String(cause.retryAfter) } },
      );
    }
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "登录失败" },
      { status: 400 },
    );
  }
}
