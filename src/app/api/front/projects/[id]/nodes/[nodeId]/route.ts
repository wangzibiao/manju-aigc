import { getSessionUser, unauthorized } from "@/server/auth";
import { deleteImageNode, updateImageNode } from "@/server/image-projects";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; nodeId: string }> };

export async function PUT(request: Request, { params }: Params) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id, nodeId } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  try {
    const data = await updateImageNode(session.id, Number(id), Number(nodeId), {
      title: typeof body.title === "string" ? body.title : undefined,
      content: typeof body.content === "string" ? body.content : undefined,
      media_url: typeof body.media_url === "string" ? body.media_url : undefined,
      x: typeof body.x === "number" ? body.x : undefined,
      y: typeof body.y === "number" ? body.y : undefined,
      width: typeof body.width === "number" ? body.width : undefined,
      height: typeof body.height === "number" ? body.height : undefined,
      meta: body.meta && typeof body.meta === "object" ? (body.meta as Record<string, unknown>) : undefined,
    });
    return Response.json({ code: 0, message: "ok", data: { node: data } });
  } catch (cause) {
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "保存失败" },
      { status: 400 },
    );
  }
}

export async function DELETE(request: Request, { params }: Params) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id, nodeId } = await params;
  try {
    const data = await deleteImageNode(session.id, Number(id), Number(nodeId));
    return Response.json({ code: 0, message: "ok", data: { id: data.id } });
  } catch (cause) {
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "删除失败" },
      { status: 400 },
    );
  }
}
