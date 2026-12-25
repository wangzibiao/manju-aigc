import { runOpenApi } from "@/server/open-api";
import { createOpenApiAiTask } from "@/server/open-api-ai";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return runOpenApi(request, "ai:invoke", async (client, log) => {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw Object.assign(new Error("请求体必须是 JSON 对象"), { status: 400 });
    }
    const data = await createOpenApiAiTask(client, body, log);
    return { data };
  });
}
