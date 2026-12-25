import { getCatalogScenario, listCatalogScenarios } from "@/server/scenarios/catalog";

export const dynamic = "force-dynamic";

function ok<T>(data: T): Response {
  return Response.json({ code: 0, message: "ok", data });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const slug = (url.searchParams.get("slug") ?? "").trim();

  try {
    if (slug) {
      const scenario = await getCatalogScenario(slug);
      if (!scenario) {
        return Response.json({ code: 404, message: "场景不存在或未发布" }, { status: 404 });
      }
      return ok(scenario);
    }
    return ok({ items: await listCatalogScenarios() });
  } catch (error) {
    console.error("[catalog] list failed", error);
    return Response.json({ code: 500, message: "读取场景目录失败" }, { status: 500 });
  }
}
