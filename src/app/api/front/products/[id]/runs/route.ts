import { ProductError, getProduct } from "@/server/products";
import { requireProductWorkbench } from "@/server/products-access";
import { listRuns } from "@/server/runs";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function seconds(value: Date | null): number | null {
  return value ? Math.floor(value.getTime() / 1000) : null;
}

export async function GET(request: Request, { params }: Params) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const { id } = await params;
  const productId = Number(id);
  try {
    await getProduct(session.id, productId);
    const { items, total } = await listRuns(session.id, { productId, limit: 20 });
    const data = {
      total,
      items: items.map((run) => ({
        id: run.id,
        status: run.status,
        recipe_key: run.recipeKey,
        actual_points: run.actualPoints,
        actual_cost: run.actualCost,
        error: run.error,
        create_time: seconds(run.createTime),
        finished_time: seconds(run.finishedAt),
      })),
    };
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    const status = cause instanceof ProductError ? cause.status : 400;
    return Response.json(
      { code: status, message: cause instanceof Error ? cause.message : "读取运行记录失败" },
      { status },
    );
  }
}
