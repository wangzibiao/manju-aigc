import { getProduct } from "@/server/products";
import { requireProductWorkbench } from "@/server/products-access";
import {
  getGraphicDeliverable,
  latestGraphicPack,
  refreshGraphicPack,
} from "@/server/production/graphic-packs";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function fail(cause: unknown) {
  const status = (cause as { status?: number }).status ?? 400;
  return Response.json(
    { code: status, message: cause instanceof Error ? cause.message : "读取图文包方案失败" },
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
    const pack =
      Number.isFinite(runId) && runId > 0
        ? await refreshGraphicPack(session.id, productId, runId)
        : await latestGraphicPack(session.id, productId);
    const deliverable = pack ? await getGraphicDeliverable(session.id, pack.run_id) : null;
    return Response.json({ code: 0, message: "ok", data: { pack, deliverable } });
  } catch (cause) {
    return fail(cause);
  }
}
