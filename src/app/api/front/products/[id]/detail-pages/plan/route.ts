import { requireProductWorkbench } from "@/server/products-access";
import { runWithPrepBilling } from "@/server/prep-billing";
import { planDetailPage } from "@/server/production/detail-pages";
import type { DetailPlanInput } from "@/lib/product-detail-pages";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as DetailPlanInput | null;
  try {
    const { result: data } = await runWithPrepBilling(
      {
        userId: session.id,
        tool: "ecom_plan",
        remark: "详情页方案 · 准备步骤",
        refType: "production_plan",
        refundIf: (result) => result.mode === "fallback",
        link: (result) => (result.run_id ? { refType: "run", refId: String(result.run_id) } : null),
      },
      () => planDetailPage(session.id, Number(id), body ?? {}),
    );
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    const status = (cause as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: cause instanceof Error ? cause.message : "生成详情页方案失败" },
      { status },
    );
  }
}
