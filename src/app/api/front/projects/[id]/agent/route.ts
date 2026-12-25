import { getSessionUser, unauthorized } from "@/server/auth";
import { chatWithWorkflowAgent } from "@/server/workflow-agent";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id } = await params;
  const projectId = Number(id);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    return Response.json({ code: 400, message: "工作流不存在" }, { status: 400 });
  }

  const body = (await request.json().catch(() => null)) as
    | {
        messages?: unknown;
        mode?: unknown;
        recipe_hint?: unknown;
        context_node_ids?: unknown;
      }
    | null;

  const contextNodeIds = Array.isArray(body?.context_node_ids)
    ? body.context_node_ids
        .map((value) => Math.round(Number(value)))
        .filter((value) => Number.isInteger(value) && value > 0)
        .slice(0, 20)
    : [];

  try {
    const data = await chatWithWorkflowAgent({
      userId: session.id,
      projectId,
      rawMessages: body?.messages,
      mode: body?.mode === "build" ? "build" : "chat",
      recipeHint: typeof body?.recipe_hint === "string" ? body.recipe_hint.slice(0, 40) : "",
      contextNodeIds,
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "AI 助理调用失败" },
      { status: 400 },
    );
  }
}
