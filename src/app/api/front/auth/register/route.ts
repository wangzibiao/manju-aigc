import { RateLimitError } from "@/server/rate-limit";
import { publicUser, registerUser } from "@/server/user-store";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as
    | { username?: string; password?: string; nickname?: string; agent_code?: string; scene?: string }
    | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  try {
    const result = await registerUser({
      username: body.username ?? "",
      password: body.password ?? "",
      nickname: body.nickname ?? "",
      agentCode: body.agent_code ?? body.scene ?? "",
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
      userAgent: request.headers.get("user-agent") ?? "",
    });
    return Response.json({
      code: 0,
      message: "ok",
      data: { token: result.token, user: publicUser(result.user) },
    });
  } catch (cause) {
    if (cause instanceof RateLimitError) {
      return Response.json(
        { code: 429, message: cause.message },
        { status: 429, headers: { "Retry-After": String(cause.retryAfter) } },
      );
    }
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "注册失败" },
      { status: 400 },
    );
  }
}
