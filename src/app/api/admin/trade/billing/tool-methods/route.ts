import {
  listFrontToolMappingOptions,
  saveFrontToolMethodMappings,
} from "@/server/billing-points";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "trade:view");
  if (session instanceof Response) return session;
  try {
    const data = await listFrontToolMappingOptions();
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "前台工具复用关系获取失败", 502);
  }
}

export async function PUT(request: Request) {
  const session = await requirePermission(request, "trade:config");
  if (session instanceof Response) return session;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || !body.mappings || typeof body.mappings !== "object" || Array.isArray(body.mappings)) {
    return fail("请求体格式错误");
  }
  try {
    const data = await saveFrontToolMethodMappings(String(session.id), {
      mappings: body.mappings as Record<string, string | null>,
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "保存前台工具复用关系失败");
  }
}
