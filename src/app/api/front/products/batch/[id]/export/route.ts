import { requireProductWorkbench } from "@/server/products-access";
import { buildProductBatchArchive } from "@/server/production/product-batch";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const { id } = await params;
  const runId = Number(id);
  if (!Number.isFinite(runId) || runId <= 0) {
    return Response.json({ code: 400, message: "缺少批量任务标识" }, { status: 400 });
  }

  try {
    const archive = await buildProductBatchArchive(session.id, runId);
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
      { code: status, message: cause instanceof Error ? cause.message : "批量导出失败" },
      { status },
    );
  }
}
