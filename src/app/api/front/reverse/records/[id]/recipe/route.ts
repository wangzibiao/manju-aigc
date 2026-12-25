import { getSessionUser, unauthorized } from "@/server/auth";
import {
  RecipeError,
  getViralCloneRecipe,
  runViralCloneRecipeAction,
} from "@/server/viral-clone-recipe";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function fail(cause: unknown) {
  const status = cause instanceof RecipeError ? cause.status : 400;
  return Response.json(
    { code: status, message: cause instanceof Error ? cause.message : "Recipe 操作失败" },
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
    const view = await getViralCloneRecipe(session.id, Number(id));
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
  const { id } = await context.params;
  try {
    const data = await runViralCloneRecipeAction(session.id, Number(id), {
      action: payload.action,
      confirm: payload.confirm,
      product_id: payload.product_id,
      provider: payload.provider,
      tts_provider: payload.tts_provider,
      voice: payload.voice,
      bgm_id: payload.bgm_id,
      bgm_volume: payload.bgm_volume,
      checkpoint: payload.checkpoint,
      target_stage: payload.target_stage,
      note: payload.note,
      verdict: payload.verdict,
      failed_shots: payload.failed_shots,
      channel: payload.channel,
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause);
  }
}
