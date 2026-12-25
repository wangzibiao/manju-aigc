import { syncApiMethodCatalog } from "@/server/api-methods/store";
import { recordAudit } from "@/server/audit";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await requirePermission(request, "openapi:manage");
  if (session instanceof Response) return session;

  try {
    const result = await syncApiMethodCatalog();
    await recordAudit({
      adminId: String(session.id),
      action: "openapi.method.sync",
      targetType: "api_method",
      targetId: "catalog",
      after: result,
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
    });
    return Response.json({ code: 0, message: "ok", data: result });
  } catch (error) {
    return Response.json(
      { code: 500, message: error instanceof Error ? error.message : "方法目录同步失败" },
      { status: 500 },
    );
  }
}
