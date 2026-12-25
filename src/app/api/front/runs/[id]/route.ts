import { getSessionUser, unauthorized } from "@/server/auth";
import { getRunDetail } from "@/server/runs";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id } = await params;
  const runId = Number(id);
  if (!Number.isInteger(runId) || runId <= 0) {
    return Response.json({ code: 400, message: "运行 ID 不合法" }, { status: 400 });
  }

  const data = await getRunDetail(session.id, runId);
  if (!data) return Response.json({ code: 404, message: "运行不存在" }, { status: 404 });
  return Response.json({ code: 0, message: "ok", data });
}
