import { getSessionUser, unauthorized } from "@/server/auth";
import { InsightError } from "@/server/insights";
import { buildReverseInsight, getReverseInsight } from "@/server/reverse-insights";

export const dynamic = "force-dynamic";

function fail(cause: unknown, fallbackStatus: number, fallbackMessage: string) {
  const status =
    cause instanceof InsightError
      ? cause.status
      : Number((cause as { status?: unknown } | null)?.status) || fallbackStatus;
  return Response.json(
    { code: status, message: cause instanceof Error ? cause.message : fallbackMessage },
    { status },
  );
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id } = await context.params;
  try {
    const data = await getReverseInsight(session.id, Number(id));
    if (!data) {
      return Response.json(
        { code: 404, message: "该解析记录还没有分镜理解" },
        { status: 404 },
      );
    }
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause, 404, "分镜理解读取失败");
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id } = await context.params;
  try {
    const data = await buildReverseInsight(session.id, Number(id));
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause, 400, "分镜理解生成失败");
  }
}
