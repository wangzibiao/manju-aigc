import { getAdminRunDetail } from "@/server/admin-runs";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const session = await requirePermission(request, "runs:view");
  if (session instanceof Response) return session;

  const { id } = await params;
  const runId = Number(id);
  if (!Number.isInteger(runId) || runId <= 0) {
    return Response.json({ code: 400, message: "运行 ID 不合法" }, { status: 400 });
  }

  try {
    const detail = await getAdminRunDetail(runId);
    return Response.json({ code: 0, message: "ok", data: detail });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 500;
    return Response.json(
      { code: status, message: error instanceof Error ? error.message : "读取运行详情失败" },
      { status },
    );
  }
}
