import { getProduct } from "@/server/products";
import { requireProductWorkbench } from "@/server/products-access";
import { getProductionDeliverable } from "@/server/production/image-qa";
import { latestMainImageSuite, refreshMainImageSuite } from "@/server/production/main-images";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function fail(cause: unknown) {
  const status = (cause as { status?: number }).status ?? 400;
  return Response.json(
    { code: status, message: cause instanceof Error ? cause.message : "读取主图方案失败" },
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
    const suite =
      Number.isFinite(runId) && runId > 0
        ? await refreshMainImageSuite(session.id, productId, runId)
        : await latestMainImageSuite(session.id, productId);
    const deliverable = suite
      ? await getProductionDeliverable(session.id, "main", suite.run_id)
      : null;
    return Response.json({ code: 0, message: "ok", data: { suite, deliverable } });
  } catch (cause) {
    return fail(cause);
  }
}
