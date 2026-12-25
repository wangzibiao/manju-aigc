import { syncAgentBusinessData } from "@/server/agents";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await requirePermission(request, "agents:manage");
  if (session instanceof Response) return session;

  if (session.role === "agent") {
    return Response.json({ code: 403, message: "代理账号不能执行全站同步" }, { status: 403 });
  }

  const data = await syncAgentBusinessData(request);
  return Response.json({ code: 0, message: "ok", data });
}
