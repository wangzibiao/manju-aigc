import { requireProductWorkbench } from "@/server/products-access";
import { runWithPrepBilling } from "@/server/prep-billing";
import { planItemSwap } from "@/server/production/item-swap";
import type { ItemSwapPlanInput } from "@/lib/product-item-swap";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as ItemSwapPlanInput | null;
  try {
    const { result: data } = await runWithPrepBilling(
      {
        userId: session.id,
        tool: "vision_analyze",
        remark: "物品替换 · 准备识别",
        refType: "production_plan",
        link: (result) =>
          result.run?.run_id ? { refType: "run", refId: String(result.run.run_id) } : null,
      },
      () => planItemSwap(session.id, Number(id), body ?? {}),
    );
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    const status = (cause as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: cause instanceof Error ? cause.message : "生成替换方案失败" },
      { status },
    );
  }
}
