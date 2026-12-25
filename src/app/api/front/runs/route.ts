import { getSessionUser, unauthorized } from "@/server/auth";
import { PlatformError } from "@/server/platform-error";
import { checkRateLimit, RateLimitError } from "@/server/rate-limit";
import { createSkillRun } from "@/server/runs/create";
import { driveRun } from "@/server/runs/drive";
import { createScenarioRun } from "@/server/scenarios/run";

export const dynamic = "force-dynamic";

function ok<T>(data: T): Response {
  return Response.json({ code: 0, message: "ok", data });
}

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
  const skillSlug = typeof payload.skillSlug === "string" ? payload.skillSlug.trim() : "";
  const scenarioSlug =
    typeof payload.scenarioSlug === "string" ? payload.scenarioSlug.trim() : "";
  if (!skillSlug && !scenarioSlug) return fail("缺少 skillSlug 或 scenarioSlug");
  if (skillSlug && scenarioSlug) return fail("skillSlug 与 scenarioSlug 只能二选一");

  const inputs = asObject(payload.inputs);
  const idempotencyKey =
    typeof payload.idempotencyKey === "string" ? payload.idempotencyKey.trim() : "";

  try {
    checkRateLimit({
      key: `runs:create:${user.id}`,
      limit: 20,
      windowMs: 60_000,
      message: "运行创建过于频繁，请稍后再试",
    });

    const created = scenarioSlug
      ? await createScenarioRun({
          userId: user.id,
          scenarioSlug,
          inputs,
          idempotencyKey,
        })
      : await createSkillRun({
          userId: user.id,
          skillSlug,
          inputs,
          idempotencyKey,
        });

    return ok(await driveRun(user.id, created.run.id));
  } catch (error) {
    if (error instanceof RateLimitError) return fail(error.message, 429, "RATE_LIMITED");
    if (error instanceof PlatformError) return fail(error.message, error.status, error.code);
    console.error("[runs] create failed", error);
    return fail("运行失败", 500, "EXECUTION_FAILED");
  }
}
