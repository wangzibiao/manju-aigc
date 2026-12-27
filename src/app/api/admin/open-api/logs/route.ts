import { listApiRequestLogs } from "@/server/open-api";
import { requireAnyPermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await requireAnyPermission(request, ["openapi:manage", "trade:config"]);
  if (session instanceof Response) return session;

  try {
    const url = new URL(request.url);
    const days = Number(url.searchParams.get("days") ?? 30);
    const page = Number(url.searchParams.get("page") ?? 1);
    const pageSize = Number(url.searchParams.get("limit") ?? url.searchParams.get("pageSize") ?? 50);
    const methodKey = url.searchParams.get("method_key") ?? url.searchParams.get("methodKey") ?? "";
    const rawConfigId = url.searchParams.get("api_config_id") ?? url.searchParams.get("apiConfigId") ?? "";
    const rawClientId = url.searchParams.get("client_id") ?? url.searchParams.get("clientId") ?? "";
    const apiConfigId = Number(rawConfigId);
    const clientId = Number(rawClientId);

    const data = await listApiRequestLogs({
      methodKey,
      apiConfigId: Number.isInteger(apiConfigId) && apiConfigId > 0 ? apiConfigId : undefined,
      clientId: Number.isInteger(clientId) && clientId > 0 ? clientId : undefined,
      days: Number.isFinite(days) && days > 0 ? days : 30,
      page: Number.isFinite(page) && page > 0 ? page : 1,
      pageSize: Number.isFinite(pageSize) && pageSize > 0 ? pageSize : 50,
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (error) {
    return Response.json(
      { code: 500, message: error instanceof Error ? error.message : "加载调用日志失败" },
      { status: 500 },
    );
  }
}
