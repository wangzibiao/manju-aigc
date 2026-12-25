import { fetchRemoteForOpenApi, runOpenApi } from "@/server/open-api";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const page = Math.max(1, Number(url.searchParams.get("page") ?? 1));
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 20)));
  const agentId = (url.searchParams.get("agent_id") ?? "").trim();
  const agentQuery = /^\d+$/.test(agentId) ? `&agent_id=${agentId}` : "";

  return runOpenApi(request, "orders:read", async () => {
    const result = await fetchRemoteForOpenApi<unknown>(
      `/admin/agent-orders?page=${page}&limit=${limit}${agentQuery}`,
    );
    if (result.code !== 0) {
      throw Object.assign(new Error(result.error), { status: result.code });
    }
    return { data: result.value };
  });
}
