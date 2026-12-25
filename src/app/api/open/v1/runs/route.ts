import {
  createOpenApiRun,
  listOpenApiRuns,
  parseOpenApiId,
  parseOpenApiLimit,
  parseOpenApiOffset,
} from "@/server/open-api-production";
import { requireOpenApiOwner, runOpenApi } from "@/server/open-api";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const status = url.searchParams.get("status") ?? "";
  const kind = url.searchParams.get("kind") ?? "";
  const productIdRaw = url.searchParams.get("product_id") ?? url.searchParams.get("productId") ?? "";
  const limit = parseOpenApiLimit(url.searchParams.get("limit"));
  const offset = parseOpenApiOffset(url.searchParams.get("offset"));

  return runOpenApi(request, "runs:read", async (client) => {
    const userId = requireOpenApiOwner(client);
    const productId = productIdRaw ? parseOpenApiId(productIdRaw, "商品标识") : undefined;
    const data = await listOpenApiRuns(userId, {
      status: status || undefined,
      kind: kind || undefined,
      productId,
      limit,
      offset,
    });
    return { data };
  });
}

export async function POST(request: Request) {
  return runOpenApi(request, "runs:write", async (client) => {
    const userId = requireOpenApiOwner(client);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw Object.assign(new Error("请求体必须是 JSON 对象"), { status: 400 });
    }
    const payload = body as Record<string, unknown>;

    const pickString = (keys: string[]): string => {
      for (const key of keys) {
        if (key in payload && payload[key] !== undefined && payload[key] !== null) {
          const value = payload[key];
          if (typeof value !== "string") {
            throw Object.assign(new Error(`${key} 必须是字符串`), { status: 400 });
          }
          return value.trim();
        }
      }
      return "";
    };

    const skillSlug = pickString(["skill_slug", "skillSlug"]);
    const scenarioSlug = pickString(["scenario_slug", "scenarioSlug"]);
    const bodyKey = pickString(["idempotency_key", "idempotencyKey"]);
    const idempotencyKey =
      bodyKey || (request.headers.get("idempotency-key")?.trim() ?? "");
    const inputs = payload.inputs === undefined ? {} : payload.inputs;

    const data = await createOpenApiRun(userId, {
      skillSlug: skillSlug || undefined,
      scenarioSlug: scenarioSlug || undefined,
      inputs,
      idempotencyKey,
    });
    return { data, message: "created" };
  });
}
