import { csvStreamResponse } from "@/server/csv-export";
import { CARD_EXPORT_HEADER, cardExportRows } from "@/server/exports";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await requirePermission(request, "trade:config");
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const ids = (url.searchParams.get("ids") ?? "")
    .split(",")
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0);

  try {
    return csvStreamResponse({
      filename: `redeem-cards-${stamp}.csv`,
      header: CARD_EXPORT_HEADER,
      rows: cardExportRows(request, {
        status: (url.searchParams.get("status") ?? "").trim(),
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
