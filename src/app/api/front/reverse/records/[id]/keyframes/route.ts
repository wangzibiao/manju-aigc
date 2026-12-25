import { getSessionUser, unauthorized } from "@/server/auth";
import {
  KeyframeError,
  generateViralCloneKeyframes,
  getViralCloneKeyframes,
  refreshViralCloneKeyframes,
  selectViralCloneKeyframe,
} from "@/server/viral-clone-keyframes";

export const dynamic = "force-dynamic";

function fail(cause: unknown) {
  const status = cause instanceof KeyframeError ? cause.status : 400;
  return Response.json(
    { code: status, message: cause instanceof Error ? cause.message : "关键帧操作失败" },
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
    const view = await getViralCloneKeyframes(session.id, Number(id));
    return Response.json({ code: 0, message: "ok", data: view });
  } catch (cause) {
    return fail(cause);
  }
}

export async function POST(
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
  const action = typeof payload.action === "string" ? payload.action : "";
  const { id } = await context.params;
  const taskId = Number(id);

  try {
    if (action === "generate") {
      const data = await generateViralCloneKeyframes(session.id, taskId, {
        shot_index: payload.shot_index,
        missing: payload.missing,
        force: payload.force,
      });
      return Response.json({ code: 0, message: "ok", data });
    }
    if (action === "select") {
      const view = await selectViralCloneKeyframe(session.id, taskId, {
        shot_index: payload.shot_index,
        task_id: payload.task_id,
      });
      return Response.json({
        code: 0,
        message: "ok",
        data: { view, generated_shots: 0, submitted_tasks: 0, points: 0 },
      });
    }
    if (action === "refresh") {
      const view = await refreshViralCloneKeyframes(session.id, taskId);
      return Response.json({
        code: 0,
        message: "ok",
        data: { view, generated_shots: 0, submitted_tasks: 0, points: 0 },
      });
    }
    return Response.json({ code: 400, message: "未知操作" }, { status: 400 });
  } catch (cause) {
    return fail(cause);
  }
}
