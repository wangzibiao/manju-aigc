import { getSessionUser, unauthorized } from "@/server/auth";
import { InsightError, getInsightShotTimeline } from "@/server/insights";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id } = await context.params;
  try {
    const data = await getInsightShotTimeline(session.id, Number(id));
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    const status = cause instanceof InsightError ? cause.status : 404;
    return Response.json(
      { code: status, message: cause instanceof Error ? cause.message : "分镜表读取失败" },
      { status },
    );
  }
}
