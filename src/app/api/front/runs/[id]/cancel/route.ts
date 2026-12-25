import { getSessionUser, unauthorized } from "@/server/auth";
import { PlatformError } from "@/server/platform-error";
import { cancelRun } from "@/server/runs/cancel";

export const dynamic = "force-dynamic";

function ok<T>(data: T): Response {
  return Response.json({ code: 0, message: "ok", data });
}

function fail(message: string, status = 400, code = "INVALID_INPUT"): Response {
  return Response.json({ code, message }, { status });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser(request);
  if (!user) return unauthorized();

  const { id } = await context.params;
  const runId = Number(id);
  if (!Number.isFinite(runId) || runId <= 0) return fail("运行 ID 无效");

  try {
    return ok(await cancelRun(user.id, runId));
  } catch (error) {
    if (error instanceof PlatformError) return fail(error.message, error.status, error.code);
    console.error("[runs] cancel failed", error);
    return fail("取消失败", 500, "EXECUTION_FAILED");
  }
}
