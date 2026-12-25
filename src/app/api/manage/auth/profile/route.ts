import { getAdminUser, unauthorized } from "@/server/auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const admin = await getAdminUser(request);
  if (!admin) return unauthorized();
  return Response.json({
    code: 0,
    message: "ok",
    data: { ...admin, status: 1 },
  });
}
