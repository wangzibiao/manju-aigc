import {
  listOpenApiDeliverables,
  parseOpenApiId,
  parseOpenApiLimit,
  parseOpenApiOffset,
} from "@/server/open-api-production";
import { requireOpenApiOwner, runOpenApi } from "@/server/open-api";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const runIdRaw = url.searchParams.get("run_id") ?? url.searchParams.get("runId") ?? "";
  const productIdRaw =
    url.searchParams.get("product_id") ?? url.searchParams.get("productId") ?? "";
  const type = (url.searchParams.get("type") ?? "").trim();
  const channel = (url.searchParams.get("channel") ?? "").trim();
  const status = (url.searchParams.get("status") ?? "").trim();
  const qaStatus = (url.searchParams.get("qa_status") ?? url.searchParams.get("qaStatus") ?? "").trim();
  const limit = parseOpenApiLimit(url.searchParams.get("limit"));
  const offset = parseOpenApiOffset(url.searchParams.get("offset"));

  return runOpenApi(request, "deliverables:read", async (client) => {
    const userId = requireOpenApiOwner(client);
    const data = await listOpenApiDeliverables(userId, {
      runId: runIdRaw ? parseOpenApiId(runIdRaw, "运行标识") : undefined,
      productId: productIdRaw ? parseOpenApiId(productIdRaw, "商品标识") : undefined,
      type: type || undefined,
      channel: channel || undefined,
      status: status || undefined,
      qaStatus: qaStatus || undefined,
      limit,
      offset,
    });
    return { data };
  });
}
