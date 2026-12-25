import { listOpenApiProjects, runOpenApi } from "@/server/open-api";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 20)));
  const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0));
  const agentId = (url.searchParams.get("agent_id") ?? "").trim();

  return runOpenApi(request, "projects:read", async () => {
    const data = await listOpenApiProjects({
      limit,
      offset,
      agentId: /^\d+$/.test(agentId) ? agentId : "",
    });
    return { data };
  });
}
