import { getSessionUser, unauthorized } from "@/server/auth";
import { runWorkflow } from "@/server/workflow-runner";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as { node_ids?: unknown } | null;
  const nodeIds = Array.isArray(body?.node_ids)
    ? body.node_ids.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0)
    : undefined;

  try {
    const data = await runWorkflow(session.id, Number(id), { nodeIds });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "运行工作流失败" },
      { status: 400 },
    );
  }
}
