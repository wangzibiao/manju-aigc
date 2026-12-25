import { unauthorized } from "@/server/auth";
import { getAdminSession } from "@/server/rbac";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await getAdminSession(request);
  if (!session) return unauthorized();

  return Response.json({ code: 0, message: "ok", data: session });
}
