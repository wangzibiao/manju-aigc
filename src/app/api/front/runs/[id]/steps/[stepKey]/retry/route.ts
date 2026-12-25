import { getSessionUser, unauthorized } from "@/server/auth";
import { PlatformError } from "@/server/platform-error";
import { retryRunStep } from "@/server/runs/retry";

export const dynamic = "force-dynamic";

function ok<T>(data: T): Response {
  return Response.json({ code: 0, message: "ok", data });
}

function fail(message: string, status = 400, code = "INVALID_INPUT"): Response {
  return Response.json({ code, message }, { status });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; stepKey: string }> },
) {
  const user = await getSessionUser(request);
  if (!user) return unauthorized();

  const { id, stepKey } = await context.params;
  const runId = Number(id);
  if (!Number.isFinite(runId) || runId <= 0) return fail("运行 ID 无效");

  const body = await request.json().catch(() => null);
  const payload =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const confirmRecharge = payload.confirmRecharge === true;
  const continueDownstream = payload.continueDownstream === true;

  try {
    const summary = await retryRunStep(
      user.id,
      runId,
      decodeURIComponent(stepKey),
      { confirmRecharge, continueDownstream },
    );
    return ok(summary);
  } catch (error) {
    if (error instanceof PlatformError) return fail(error.message, error.status, error.code);
    console.error("[runs] retry failed", error);
    return fail("重试失败", 500, "EXECUTION_FAILED");
  }
}
