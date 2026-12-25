import { getSessionUser } from "@/server/auth";
import { productWorkbenchEnabled } from "@/server/products-access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await getSessionUser(request);
  const enabled = session ? await productWorkbenchEnabled(session.id) : false;
  return Response.json({ code: 0, message: "ok", data: { enabled } });
}
