import { getSessionUser, unauthorized } from "@/server/auth";
import { generateProjectImage } from "@/server/image-projects";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id } = await context.params;
  const body = (await request.json().catch(() => null)) as
    | { node_id?: number; prompt?: string; aspect_ratio?: string; resolution?: string }
    | null;
  if (!body || !body.prompt?.trim()) {
    return Response.json({ code: 400, message: "请输入提示词" }, { status: 400 });
  }

  try {
    const data = await generateProjectImage(session.id, Number(id), {
      nodeId: Number(body.node_id ?? 0),
      prompt: body.prompt,
      aspectRatio: body.aspect_ratio,
      resolution: body.resolution,
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "生成失败" },
      { status: 400 },
    );
  }
}
