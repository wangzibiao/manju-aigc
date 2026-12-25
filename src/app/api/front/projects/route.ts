import { getSessionUser, unauthorized } from "@/server/auth";
import { createImageProject, listImageProjects } from "@/server/image-projects";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();
  const data = await listImageProjects(session.id);
  return Response.json({ code: 0, message: "ok", data });
}

export async function POST(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const body = (await request.json().catch(() => null)) as { title?: string } | null;
  try {
    const data = await createImageProject(session.id, body?.title ?? "");
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "创建项目失败" },
      { status: 400 },
    );
  }
}
