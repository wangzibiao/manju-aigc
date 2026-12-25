import { requireProductWorkbench } from "@/server/products-access";
import { pumpProductBatch, retryProductBatchItem } from "@/server/production/product-batch";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function fail(cause: unknown) {
  const status = (cause as { status?: number }).status ?? 400;
  return Response.json(
    { code: status, message: cause instanceof Error ? cause.message : "批量任务操作失败" },
    { status },
  );
}

export async function POST(request: Request, { params }: Params) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const { id } = await params;
  const runId = Number(id);
  if (!Number.isFinite(runId) || runId <= 0) {
    return Response.json({ code: 400, message: "缺少批量任务标识" }, { status: 400 });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const action = typeof body?.action === "string" ? body.action : "pump";

  try {
    if (action === "retry") {
      const productId = Number(body?.product_id);
      if (!Number.isFinite(productId) || productId <= 0) {
        return Response.json({ code: 400, message: "缺少商品标识" }, { status: 400 });
      }
      const batch = await retryProductBatchItem(session.id, runId, Math.trunc(productId));
      return Response.json({ code: 0, message: "ok", data: { batch } });
    }
    const batch = await pumpProductBatch(session.id, runId);
    return Response.json({ code: 0, message: "ok", data: { batch } });
  } catch (cause) {
    return fail(cause);
  }
}
