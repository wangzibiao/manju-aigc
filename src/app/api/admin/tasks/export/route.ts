import { csvStreamResponse } from "@/server/csv-export";
import { TASK_EXPORT_HEADERS, taskExportRows } from "@/server/exports";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await requirePermission(request, "tasks:view");
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  const kind = url.searchParams.get("kind") === "generation" ? "generation" : "parse";
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const ids = (url.searchParams.get("ids") ?? "")
    .split(",")
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0);

  try {
    return csvStreamResponse({
      filename: `${kind}-tasks-${stamp}.csv`,
      header: TASK_EXPORT_HEADERS[kind],
      rows: taskExportRows(request, {
        kind,
        type: (url.searchParams.get("type") ?? "").trim(),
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
