import { getSessionUser, unauthorized } from "@/server/auth";
import { InsightError, getInsightShot } from "@/server/insights";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; index: string }> },
) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id, index } = await context.params;
  try {
    const data = await getInsightShot(session.id, Number(id), Number(index));
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    const status = cause instanceof InsightError ? cause.status : 404;
    return Response.json(
      { code: status, message: cause instanceof Error ? cause.message : "分镜不存在" },
      { status },
    );
  }
}
