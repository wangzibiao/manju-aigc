import { getSessionUser, unauthorized } from "@/server/auth";
import { getPaymentOrder } from "@/server/payments";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ orderNo: string }> },
) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { orderNo } = await context.params;

  try {
    const data = await getPaymentOrder(orderNo, session.id);
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return Response.json(
      { code: 404, message: cause instanceof Error ? cause.message : "订单不存在" },
      { status: 404 },
    );
  }
}
