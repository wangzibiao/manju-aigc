import { adminPackageList } from "@/server/packages";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await requirePermission(request, "trade:config");
  if (session instanceof Response) return session;

  try {
    const data = await adminPackageList();
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return Response.json(
      { code: 502, message: cause instanceof Error ? cause.message : "套餐获取失败" },
      { status: 502 },
    );
  }
}
