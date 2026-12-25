import { getOpenApiRunDetail, parseOpenApiId } from "@/server/open-api-production";
import { requireOpenApiOwner, runOpenApi } from "@/server/open-api";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const { id } = await params;

  return runOpenApi(request, "runs:read", async (client) => {
    const userId = requireOpenApiOwner(client);
    const runId = parseOpenApiId(id, "运行标识");
    return { data: await getOpenApiRunDetail(userId, runId) };
  });
}
