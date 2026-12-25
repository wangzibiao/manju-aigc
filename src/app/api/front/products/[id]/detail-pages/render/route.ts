import { requireProductWorkbench } from "@/server/products-access";
import { renderDetailPage } from "@/server/production/detail-pages";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const runId = Number(body?.run_id);
  if (!Number.isFinite(runId) || runId <= 0) {
    return Response.json({ code: 400, message: "缺少方案标识" }, { status: 400 });
  }
  try {
    const page = await renderDetailPage(session.id, Number(id), {
      run_id: runId,
      width: body?.width,
    });
    return Response.json({ code: 0, message: "ok", data: { page } });
  } catch (cause) {
    const status = (cause as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: cause instanceof Error ? cause.message : "渲染详情页失败" },
      { status },
    );
  }
}
