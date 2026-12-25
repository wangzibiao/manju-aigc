import { exportOpenApiDeliverable, parseOpenApiId } from "@/server/open-api-production";
import { requireOpenApiOwner, runOpenApiBinary } from "@/server/open-api";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const { id } = await params;

  return runOpenApiBinary(request, "deliverables:export", async (client) => {
    const userId = requireOpenApiOwner(client);
    const deliverableId = parseOpenApiId(id, "成品标识");
    const archive = await exportOpenApiDeliverable(userId, deliverableId);
    return {
      data: archive.buffer,
      fileName: archive.fileName,
      contentType: "application/zip",
      message: archive.fileName,
    };
  });
}
