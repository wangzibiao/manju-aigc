import { getSessionUser, unauthorized } from "@/server/auth";
import { listPointLogs } from "@/server/user-store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const url = new URL(request.url);
  const type = url.searchParams.get("type") ?? "consume";
  const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 20));

  const data = await listPointLogs(session.id, type, page, limit);
  return Response.json({ code: 0, message: "ok", data });
}
