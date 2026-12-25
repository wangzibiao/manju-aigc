import { runOpenApi } from "@/server/open-api";
import { getOpenApiAiTask } from "@/server/open-api-ai";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const { id } = await params;
  const url = new URL(request.url);
  const reqKey = url.searchParams.get("req_key") ?? url.searchParams.get("reqKey") ?? "";

  return runOpenApi(request, "ai:invoke", async (client, log) => {
    const data = await getOpenApiAiTask(client, id, reqKey, log);
    return { data };
  });
}
