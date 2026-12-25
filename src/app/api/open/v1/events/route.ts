import { listOpenApiEvents, runOpenApi } from "@/server/open-api";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 20)));
  const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0));
  const days = Math.min(30, Math.max(1, Number(url.searchParams.get("days") ?? 7)));

  return runOpenApi(request, "events:read", async () => {
    const data = await listOpenApiEvents({ limit, offset, days });
    return { data };
  });
}
