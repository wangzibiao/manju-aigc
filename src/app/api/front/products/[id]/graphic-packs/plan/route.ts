import { requireProductWorkbench } from "@/server/products-access";
import { runWithPrepBilling } from "@/server/prep-billing";
import { planGraphicPack } from "@/server/production/graphic-packs";
import type { GraphicPlanInput } from "@/lib/product-graphic-pack";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as GraphicPlanInput | null;
  try {
    const { result: data } = await runWithPrepBilling(
      {
        userId: session.id,
        tool: "ecom_plan",
        remark: "图文包方案 · 准备步骤",
        refType: "production_plan",
        refundIf: (result) => result.mode === "fallback" && result.article_mode === "fallback",
        link: (result) => (result.run_id ? { refType: "run", refId: String(result.run_id) } : null),
      },
      () => planGraphicPack(session.id, Number(id), body ?? {}),
    );
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    const status = (cause as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: cause instanceof Error ? cause.message : "生成图文包方案失败" },
      { status },
    );
  }
}
