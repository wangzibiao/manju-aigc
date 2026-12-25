import { revokeUserSession } from "@/server/user-store";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const token = request.headers.get("x-user-token") ?? "";
  await revokeUserSession(token).catch(() => undefined);
  return Response.json({ code: 0, message: "ok", data: null });
}
