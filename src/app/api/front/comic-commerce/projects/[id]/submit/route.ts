import { getSessionUser, unauthorized } from "@/server/auth";
import { submitComicProject } from "@/server/comics";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id } = await context.params;
  const body = (await request.json().catch(() => null)) as
    | { prompt?: string; product_info?: string; product_file_url?: string }
    | null;

  try {
    const data = await submitComicProject(session.id, Number(id), {
      prompt: body?.prompt ?? "",
      productInfo: body?.product_info ?? "",
      productFileUrl: body?.product_file_url ?? "",
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "提交失败" },
      { status: 400 },
    );
  }
}
