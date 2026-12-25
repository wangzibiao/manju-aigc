import { getSessionUser, unauthorized } from "@/server/auth";
import { duplicateImageProject } from "@/server/image-projects";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id } = await params;
  try {
    const data = await duplicateImageProject(session.id, Number(id));
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "复制工作流失败" },
      { status: 400 },
    );
  }
}
