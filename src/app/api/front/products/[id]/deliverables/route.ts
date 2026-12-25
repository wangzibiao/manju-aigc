import { requireProductWorkbench } from "@/server/products-access";
import { listProductDeliverables } from "@/server/production/deliverables";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const { id } = await params;
  const productId = Number(id);
  if (!Number.isFinite(productId) || productId <= 0) {
    return Response.json({ code: 400, message: "商品标识不合法" }, { status: 400 });
  }

  const items = await listProductDeliverables(session.id, productId);
  return Response.json({ code: 0, message: "ok", data: { items } });
}
