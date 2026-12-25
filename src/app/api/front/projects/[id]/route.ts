import { getSessionUser, unauthorized } from "@/server/auth";
import { deleteImageProject, getImageProject, updateImageProject } from "@/server/image-projects";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id } = await params;
  try {
    const data = await getImageProject(session.id, Number(id));
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return Response.json(
      { code: 404, message: cause instanceof Error ? cause.message : "项目不存在" },
      { status: 404 },
    );
  }
}

export async function PUT(request: Request, { params }: Params) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as
    | { title?: string; description?: string; viewport?: { x: number; y: number; zoom: number } }
    | null;

  try {
    const data = await updateImageProject(session.id, Number(id), body ?? {});
    return Response.json({ code: 0, message: "ok", data });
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

  const { id } = await params;
  try {
    await deleteImageProject(session.id, Number(id));
    return Response.json({ code: 0, message: "ok", data: null });
  } catch (cause) {
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "删除失败" },
      { status: 400 },
    );
  }
}
