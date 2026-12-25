import { getOpenApiDeliverable, parseOpenApiId } from "@/server/open-api-production";
import { requireOpenApiOwner, runOpenApi } from "@/server/open-api";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const { id } = await params;

  return runOpenApi(request, "deliverables:read", async (client) => {
    const userId = requireOpenApiOwner(client);
    const deliverableId = parseOpenApiId(id, "成品标识");
    return { data: await getOpenApiDeliverable(userId, deliverableId) };
  });
}
