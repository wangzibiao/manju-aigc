import { getSessionUser, unauthorized } from "@/server/auth";
import {
  ClonePlanError,
  getViralClonePlan,
  saveViralClonePlan,
} from "@/server/viral-clone-plan";

export const dynamic = "force-dynamic";

function fail(cause: unknown) {
  const status = cause instanceof ClonePlanError ? cause.status : 400;
  const issues = cause instanceof ClonePlanError ? cause.issues : [];
  return Response.json(
    {
      code: status,
      message: cause instanceof Error ? cause.message : "改写方案操作失败",
      data: issues.length ? { issues } : undefined,
    },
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
    const data = await getViralClonePlan(session.id, Number(id));
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause);
  }
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ code: 400, message: "请求体必须是 JSON 对象" }, { status: 400 });
  }
  const payload = body as Record<string, unknown>;
  const plan = Object.prototype.hasOwnProperty.call(payload, "plan") ? payload.plan : payload;

  const { id } = await context.params;
  try {
    const data = await saveViralClonePlan(session.id, Number(id), plan);
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause);
  }
}
