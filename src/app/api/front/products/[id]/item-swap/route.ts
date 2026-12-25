import { requireProductWorkbench } from "@/server/products-access";
import { getItemSwapRun, refreshItemSwap } from "@/server/production/item-swap";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const { id } = await params;
  const productId = Number(id);
  const runId = Number(new URL(request.url).searchParams.get("run_id") ?? 0);
  try {
    const run =
      Number.isFinite(runId) && runId > 0
        ? await refreshItemSwap(session.id, productId, runId)
        : await getItemSwapRun(session.id, productId);
    return Response.json({ code: 0, message: "ok", data: { run } });
  } catch (cause) {
    const status = (cause as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: cause instanceof Error ? cause.message : "读取替换方案失败" },
      { status },
    );
  }
}
