import { getSessionUser, unauthorized } from "@/server/auth";
import {
  InsightError,
  createInsight,
  listInsights,
} from "@/server/insights";

export const dynamic = "force-dynamic";

function fail(cause: unknown) {
  const status = cause instanceof InsightError ? cause.status : 400;
  const issues = cause instanceof InsightError ? cause.issues : [];
  return Response.json(
    {
      code: status,
      message: cause instanceof Error ? cause.message : "Insight 操作失败",
      data: issues.length ? { issues } : undefined,
    },
    { status },
  );
}

export async function GET(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const url = new URL(request.url);
  try {
    const data = await listInsights(session.id, {
      type: url.searchParams.get("type") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
      limit: Number(url.searchParams.get("limit") ?? 0) || undefined,
      offset: Number(url.searchParams.get("offset") ?? 0) || undefined,
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause);
  }
}

export async function POST(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return Response.json({ code: 400, message: "请求体必须是 JSON 对象" }, { status: 400 });
  }

  const payload = Object.prototype.hasOwnProperty.call(body, "payload") ? body.payload : body;
  const confidence =
    typeof body.confidence === "number" && Number.isFinite(body.confidence)
      ? body.confidence
      : undefined;
  try {
    const data = await createInsight(session.id, {
      payload,
      confidence,
      evidence: body.evidence,
      status: typeof body.status === "string" ? body.status : undefined,
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause);
  }
}
