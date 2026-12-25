import { getProduct } from "@/server/products";
import { requireProductWorkbench } from "@/server/products-access";
import { latestDetailPage, refreshDetailPage } from "@/server/production/detail-pages";
import { getProductionDeliverable } from "@/server/production/image-qa";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function fail(cause: unknown) {
  const status = (cause as { status?: number }).status ?? 400;
  return Response.json(
    { code: status, message: cause instanceof Error ? cause.message : "读取详情页方案失败" },
    { status },
  );
}

export async function GET(request: Request, { params }: Params) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const { id } = await params;
  const productId = Number(id);
  const runId = Number(new URL(request.url).searchParams.get("run_id") ?? 0);
  try {
    await getProduct(session.id, productId);
    const page =
      Number.isFinite(runId) && runId > 0
        ? await refreshDetailPage(session.id, productId, runId)
        : await latestDetailPage(session.id, productId);
    const deliverable = page
      ? await getProductionDeliverable(session.id, "detail", page.run_id)
      : null;
    return Response.json({ code: 0, message: "ok", data: { page, deliverable } });
  } catch (cause) {
    return fail(cause);
  }
}
