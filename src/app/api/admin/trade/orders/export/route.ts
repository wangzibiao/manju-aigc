import { csvStreamResponse } from "@/server/csv-export";
import { ORDER_EXPORT_HEADER, orderExportRows } from "@/server/exports";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await requirePermission(request, "trade:view");
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const ids = (url.searchParams.get("ids") ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  try {
    return csvStreamResponse({
      filename: `orders-${stamp}.csv`,
      header: ORDER_EXPORT_HEADER,
      rows: orderExportRows(request, {
        keyword: (url.searchParams.get("keyword") ?? "").trim(),
        status: (url.searchParams.get("status") ?? "").trim(),
        channel: (url.searchParams.get("channel") ?? "").trim(),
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
