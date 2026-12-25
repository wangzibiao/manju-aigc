import { getSessionUser, unauthorized } from "@/server/auth";
import { InsightError, getInsight } from "@/server/insights";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id } = await context.params;
  try {
    const data = await getInsight(session.id, Number(id));
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    const status = cause instanceof InsightError ? cause.status : 404;
    return Response.json(
      { code: status, message: cause instanceof Error ? cause.message : "Insight 不存在" },
      { status },
    );
  }
}
