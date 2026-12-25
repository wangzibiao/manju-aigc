import { loadFrontBillingPoints } from "@/server/billing-points";

export const dynamic = "force-dynamic";

export async function GET() {
  const costs = await loadFrontBillingPoints();
  return Response.json({ code: 0, message: "ok", data: costs });
}
