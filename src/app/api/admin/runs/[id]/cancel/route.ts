import { adminCancelRun } from "@/server/admin-runs";
import { recordAudit } from "@/server/audit";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const session = await requirePermission(request, "runs:cancel");
  if (session instanceof Response) return session;

  const { id } = await params;
  const runId = Number(id);
  if (!Number.isInteger(runId) || runId <= 0) {
    return Response.json({ code: 400, message: "运行 ID 不合法" }, { status: 400 });
  }

  try {
    const detail = await adminCancelRun(runId);
    await recordAudit({
      adminId: String(session.id),
      action: "run.cancel",
      targetType: "run",
      targetId: String(runId),
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
    });
    return Response.json({ code: 0, message: "ok", data: detail });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 500;
    return Response.json(
      { code: status, message: error instanceof Error ? error.message : "取消运行失败" },
      { status },
    );
  }
}
