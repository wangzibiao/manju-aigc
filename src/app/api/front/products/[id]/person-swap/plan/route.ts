import { requireProductWorkbench } from "@/server/products-access";
import { runWithPrepBilling } from "@/server/prep-billing";
import { planPersonSwap } from "@/server/production/person-swap";
import type { PersonSwapPlanInput } from "@/lib/product-person-swap";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as PersonSwapPlanInput | null;
  try {
    const { result: data } = await runWithPrepBilling(
      {
        userId: session.id,
        tool: "vision_analyze",
        remark: "人物换装 · 准备识别",
        refType: "production_plan",
        link: (result) =>
          result.run?.run_id ? { refType: "run", refId: String(result.run.run_id) } : null,
      },
      () => planPersonSwap(session.id, Number(id), body ?? {}),
    );
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    const status = (cause as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: cause instanceof Error ? cause.message : "生成换装方案失败" },
      { status },
    );
  }
}
