import { getSessionUser, unauthorized } from "@/server/auth";
import { listGenerationRecords } from "@/server/creations";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const url = new URL(request.url);
  const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 10));
  const type = url.searchParams.get("type") ?? "";

  const data = await listGenerationRecords(session.id, page, limit, type);
  return Response.json({ code: 0, message: "ok", data });
}
