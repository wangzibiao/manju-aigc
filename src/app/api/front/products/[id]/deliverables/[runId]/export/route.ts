import { requireProductWorkbench } from "@/server/products-access";
import { buildDeliverableArchive } from "@/server/production/deliverables";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; runId: string }> };

export async function GET(request: Request, { params }: Params) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const { id, runId } = await params;
  const productId = Number(id);
  const run = Number(runId);
  if (!Number.isFinite(productId) || productId <= 0 || !Number.isFinite(run) || run <= 0) {
    return Response.json({ code: 400, message: "商品或运行标识不合法" }, { status: 400 });
  }

  const url = new URL(request.url);
  const typeParam = url.searchParams.get("type");
  const type = typeParam === "detail" ? "detail_page" : typeParam === "article" ? "article" : "image_set";

  try {
    const archive = await buildDeliverableArchive(session.id, productId, run, type);
    return new Response(new Uint8Array(archive.buffer), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Length": String(archive.buffer.length),
        "Content-Disposition": `attachment; filename="${archive.fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (cause) {
    const status = (cause as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: cause instanceof Error ? cause.message : "导出失败" },
      { status },
    );
  }
}
