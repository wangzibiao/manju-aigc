import { listComicProjects } from "@/server/comics";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ categoryId: string }> },
) {
  const { categoryId } = await context.params;
  const data = await listComicProjects(Number(categoryId));
  return Response.json({ code: 0, message: "ok", data });
}
