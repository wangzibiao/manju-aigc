import { getSessionUser, unauthorized, type SessionUser } from "@/server/auth";

export async function productWorkbenchEnabled(userId: number): Promise<boolean> {
  return Number.isSafeInteger(userId) && userId > 0;
}

export async function requireProductWorkbench(
  request: Request,
): Promise<SessionUser | Response> {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();
  return session;
}
