import { getSessionUser, unauthorized } from "@/server/auth";
import { confirmAgentScenario } from "@/server/agent/planner";
import { PlatformError } from "@/server/platform-error";
import { checkRateLimit, RateLimitError } from "@/server/rate-limit";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400, code = "INVALID_INPUT"): Response {
  return Response.json({ code, message }, { status });
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export async function POST(request: Request) {
  const user = await getSessionUser(request);
  if (!user) return unauthorized();

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return fail("请求体格式错误");
  }
  const payload = body as Record<string, unknown>;
  if (payload.confirm !== true) {
    return fail("请先确认场景、输入与预计点数");
  }
  const scenarioSlug = typeof payload.scenarioSlug === "string" ? payload.scenarioSlug.trim() : "";
  if (!scenarioSlug) return fail("缺少 scenarioSlug");
  const idempotencyKey =
    typeof payload.idempotencyKey === "string" ? payload.idempotencyKey.trim() : "";

  try {
    checkRateLimit({
      key: `agent:run:${user.id}`,
      limit: 10,
      windowMs: 60_000,
      message: "Agent 运行过于频繁，请稍后再试",
    });
    const summary = await confirmAgentScenario({
      userId: user.id,
      scenarioSlug,
      inputs: asObject(payload.inputs),
      idempotencyKey,
    });
    return Response.json({ code: 0, message: "ok", data: summary });
  } catch (error) {
    if (error instanceof RateLimitError) return fail(error.message, 429, "RATE_LIMITED");
    if (error instanceof PlatformError) return fail(error.message, error.status, error.code);
    console.error("[agent] run failed", error);
    return fail("运行失败", 500, "EXECUTION_FAILED");
  }
}
