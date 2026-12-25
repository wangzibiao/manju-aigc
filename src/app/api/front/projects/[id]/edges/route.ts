import { getSessionUser, unauthorized } from "@/server/auth";
import { createImageEdge } from "@/server/image-projects";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const source = Number(body.source_node_id);
  const target = Number(body.target_node_id);
  if (!Number.isInteger(source) || !Number.isInteger(target) || source <= 0 || target <= 0) {
    return Response.json({ code: 400, message: "连线节点错误" }, { status: 400 });
  }

  try {
    const edge = await createImageEdge(session.id, Number(id), {
      source_node_id: source,
      target_node_id: target,
      source_handle: typeof body.source_handle === "string" ? body.source_handle : "",
      label: typeof body.label === "string" ? body.label : "",
    });
    return Response.json({ code: 0, message: "ok", data: { edge } });
  } catch (cause) {
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "创建连线失败" },
      { status: 400 },
    );
  }
}
