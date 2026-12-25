import { getSessionUser, unauthorized } from "@/server/auth";
import { planScenario } from "@/server/agent/planner";
import { checkRateLimit, RateLimitError } from "@/server/rate-limit";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400, code = "INVALID_INPUT"): Response {
  return Response.json({ code, message }, { status });
}

export async function POST(request: Request) {
  const user = await getSessionUser(request);
  if (!user) return unauthorized();

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return fail("请求体格式错误");
  }
  const payload = body as Record<string, unknown>;
  const message = typeof payload.message === "string" ? payload.message.trim() : "";
  if (!message) return fail("请描述想做的内容");
  if (message.length > 2000) return fail("描述不能超过 2000 字");

  try {
    checkRateLimit({
      key: `agent:plan:${user.id}`,
      limit: 20,
      windowMs: 60_000,
      message: "规划过于频繁，请稍后再试",
    });
    const plan = await planScenario({
      userId: user.id,
      message,
      inputs: payload.inputs as Record<string, unknown>,
    });
    if (!plan) {
      return Response.json({
        code: 0,
        message: "ok",
        data: { plan: null, items: [], hint: "暂无可用场景，请先在后台发布场景" },
      });
    }
    return Response.json({
      code: 0,
      message: "ok",
      data: { plan, items: plan.candidates, hint: "" },
    });
  } catch (error) {
    if (error instanceof RateLimitError) return fail(error.message, 429, "RATE_LIMITED");
    console.error("[agent] plan failed", error);
    return fail("场景规划失败", 500, "EXECUTION_FAILED");
  }
}
