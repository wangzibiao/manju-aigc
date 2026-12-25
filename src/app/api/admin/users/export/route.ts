import { csvStreamResponse } from "@/server/csv-export";
import { USER_EXPORT_HEADER, userExportRows } from "@/server/exports";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await requirePermission(request, "users:view");
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const ids = (url.searchParams.get("ids") ?? "")
    .split(",")
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0);
  const agentId = Number(url.searchParams.get("agent_id") ?? 0);

  try {
    return csvStreamResponse({
      filename: `users-${stamp}.csv`,
      header: USER_EXPORT_HEADER,
      rows: userExportRows(request, {
        keyword: (url.searchParams.get("keyword") ?? "").trim(),
        agentId: agentId > 0 ? agentId : undefined,
        ids,
      }),
    });
  } catch (cause) {
    return Response.json(
      { code: 502, message: cause instanceof Error ? cause.message : "导出失败" },
      { status: 502 },
    );
  }
}
