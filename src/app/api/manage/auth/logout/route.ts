import { revokeAdminSession } from "@/server/admin-auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const header = request.headers.get("authorization")?.trim() ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  await revokeAdminSession(token).catch(() => undefined);
  return Response.json({ code: 0, message: "ok", data: null });
}
