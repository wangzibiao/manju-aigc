import { listPaymentMethods } from "@/server/payments";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ code: 0, message: "ok", data: listPaymentMethods() });
}
