import { adminRetryRun } from "@/server/admin-runs";
import { recordAudit } from "@/server/audit";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const session = await requirePermission(request, "runs:retry");
  if (session instanceof Response) return session;

  const { id } = await params;
  const runId = Number(id);
  if (!Number.isInteger(runId) || runId <= 0) {
    return Response.json({ code: 400, message: "运行 ID 不合法" }, { status: 400 });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });
  }

  try {
    const detail = await adminRetryRun(runId, {
      stepKey: typeof body.stepKey === "string" ? body.stepKey.slice(0, 64) : "",
      confirmRecharge: body.confirmRecharge === true,
      continueDownstream: body.continueDownstream === true,
    });
    await recordAudit({
      adminId: String(session.id),
      action: "run.retry",
      targetType: "run",
      targetId: String(runId),
      after: {
        stepKey: typeof body.stepKey === "string" ? body.stepKey : "",
        confirmRecharge: body.confirmRecharge === true,
        continueDownstream: body.continueDownstream === true,
      },
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
    });
    return Response.json({ code: 0, message: "ok", data: detail });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 500;
    return Response.json(
      { code: status, message: error instanceof Error ? error.message : "重试运行失败" },
      { status },
    );
  }
}
