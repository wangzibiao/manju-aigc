import { getSessionUser, unauthorized } from "@/server/auth";
import { PlatformError } from "@/server/platform-error";
import {
  AudioError,
  generateViralCloneAudio,
  getViralCloneAudio,
  setViralCloneAudioBgm,
} from "@/server/viral-clone-audio";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

function fail(cause: unknown) {
  const status =
    cause instanceof AudioError
      ? cause.status
      : cause instanceof PlatformError
        ? cause.status
        : 400;
  return Response.json(
    { code: status, message: cause instanceof Error ? cause.message : "配音操作失败" },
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
    const view = await getViralCloneAudio(session.id, Number(id));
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
      const data = await generateViralCloneAudio(session.id, taskId, {
        shot_index: payload.shot_index,
        missing: payload.missing,
        provider: payload.provider,
        voice: payload.voice,
      });
      return Response.json({ code: 0, message: "ok", data });
    }
    if (action === "set_bgm") {
      const view = await setViralCloneAudioBgm(session.id, taskId, {
        bgm_id: payload.bgm_id,
        volume: payload.volume,
      });
      return Response.json({
        code: 0,
        message: "ok",
        data: {
          view,
          generated_shots: 0,
          succeeded_shots: 0,
          failed_shots: 0,
          cue_count: view.cue_count,
        },
      });
    }
    return Response.json({ code: 400, message: "未知操作" }, { status: 400 });
  } catch (cause) {
    return fail(cause);
  }
}
