import { requireProductWorkbench } from "@/server/products-access";
import { getPersonSwapRun, refreshPersonSwap } from "@/server/production/person-swap";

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
        ? await refreshPersonSwap(session.id, productId, runId)
        : await getPersonSwapRun(session.id, productId);
    return Response.json({ code: 0, message: "ok", data: { run } });
  } catch (cause) {
    const status = (cause as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: cause instanceof Error ? cause.message : "读取换装方案失败" },
      { status },
    );
  }
}
