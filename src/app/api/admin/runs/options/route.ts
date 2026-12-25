import { listRunScenarioOptions } from "@/server/admin-runs";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await requirePermission(request, "runs:view");
  if (session instanceof Response) return session;

  try {
    const items = await listRunScenarioOptions();
    return Response.json({ code: 0, message: "ok", data: { items } });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 500;
    return Response.json(
      { code: status, message: error instanceof Error ? error.message : "读取场景选项失败" },
      { status },
    );
  }
}
