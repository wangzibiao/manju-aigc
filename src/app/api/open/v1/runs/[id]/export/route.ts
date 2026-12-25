import { exportOpenApiRun, parseOpenApiId } from "@/server/open-api-production";
import { requireOpenApiOwner, runOpenApiBinary } from "@/server/open-api";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const { id } = await params;

  return runOpenApiBinary(request, "deliverables:export", async (client) => {
    const userId = requireOpenApiOwner(client);
    const runId = parseOpenApiId(id, "运行标识");
    const archive = await exportOpenApiRun(userId, runId);
    return {
      data: archive.buffer,
      fileName: archive.fileName,
      contentType: "application/zip",
      message: archive.fileName,
    };
  });
}
