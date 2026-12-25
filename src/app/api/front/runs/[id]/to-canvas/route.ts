import { getSessionUser, unauthorized } from "@/server/auth";
import { PlatformError } from "@/server/platform-error";
import { checkRateLimit, RateLimitError } from "@/server/rate-limit";
import { runToCanvas } from "@/server/scenarios/to-canvas";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function fail(message: string, status = 400, code = "INVALID_INPUT"): Response {
  return Response.json({ code, message }, { status });
}

export async function POST(request: Request, { params }: Params) {
  const user = await getSessionUser(request);
  if (!user) return unauthorized();

  const { id } = await params;
  const runId = Number(id);
  if (!Number.isInteger(runId) || runId <= 0) return fail("运行 ID 无效");

  const body = await request.json().catch(() => null);
  const title =
    body && typeof body === "object" && !Array.isArray(body)
      ? String((body as Record<string, unknown>).title ?? "")
      : "";

  try {
    checkRateLimit({
      key: `runs:to-canvas:${user.id}`,
      limit: 10,
      windowMs: 60_000,
      message: "导入画布过于频繁，请稍后再试",
    });
    const result = await runToCanvas({ userId: user.id, runId, title });
    return Response.json({ code: 0, message: "ok", data: result });
  } catch (error) {
    if (error instanceof RateLimitError) return fail(error.message, 429, "RATE_LIMITED");
    if (error instanceof PlatformError) return fail(error.message, error.status, error.code);
    console.error("[runs] to canvas failed", error);
    return fail("导入画布失败", 500, "EXECUTION_FAILED");
  }
}
