import { runOpenApi } from "@/server/open-api";
import { getPublicApiMethods } from "@/server/open-api-ai";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const reqKey = url.searchParams.get("req_key") ?? url.searchParams.get("reqKey") ?? "";

  return runOpenApi(request, "ai:invoke", async (_client, log) => {
    const items = await getPublicApiMethods(reqKey, log);
    return { data: { items } };
  });
}
