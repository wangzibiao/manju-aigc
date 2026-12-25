import { getSessionUser, unauthorized } from "@/server/auth";
import { deleteImageEdge } from "@/server/image-projects";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; edgeId: string }> };

export async function DELETE(request: Request, { params }: Params) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id, edgeId } = await params;
  try {
    const data = await deleteImageEdge(session.id, Number(id), Number(edgeId));
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "删除连线失败" },
      { status: 400 },
    );
  }
}
