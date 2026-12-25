import { getSessionUser, unauthorized } from "@/server/auth";
import { createImageNode } from "@/server/image-projects";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const type = typeof body.type === "string" ? body.type.toLowerCase() : "";

  try {
    const data = await createImageNode(session.id, Number(id), {
      type,
      title: typeof body.title === "string" ? body.title : undefined,
      content: typeof body.content === "string" ? body.content : undefined,
      x: typeof body.x === "number" ? body.x : undefined,
      y: typeof body.y === "number" ? body.y : undefined,
      width: typeof body.width === "number" ? body.width : undefined,
      height: typeof body.height === "number" ? body.height : undefined,
      meta: body.meta && typeof body.meta === "object" ? (body.meta as Record<string, unknown>) : undefined,
    });
    return Response.json({ code: 0, message: "ok", data: { node: data } });
  } catch (cause) {
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "创建节点失败" },
      { status: 400 },
    );
  }
}
