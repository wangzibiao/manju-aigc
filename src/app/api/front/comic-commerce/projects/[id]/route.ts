import { getComicProject } from "@/server/comics";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  try {
    const data = await getComicProject(Number(id));
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return Response.json(
      { code: 404, message: cause instanceof Error ? cause.message : "项目不存在" },
      { status: 404 },
    );
  }
}
