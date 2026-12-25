import { requirePermission } from "@/server/rbac";
import { listAdminWorkflows, updateWorkflowFlags } from "@/server/workflows-admin";

export const dynamic = "force-dynamic";

function ok<T>(data: T): Response {
  return Response.json({ code: 0, message: "ok", data });
}

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

function normalizeIds(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const result: number[] = [];
  for (const item of value) {
    const id = Number(item);
    if (!Number.isInteger(id) || id <= 0 || result.includes(id)) continue;
    result.push(id);
    if (result.length >= 200) break;
  }
  return result;
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "content:view");
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  const filterParam = url.searchParams.get("filter") ?? "all";
  const filter = filterParam === "public" || filterParam === "official" ? filterParam : "all";
  const data = await listAdminWorkflows({
    keyword: (url.searchParams.get("keyword") ?? "").trim(),
    filter,
    page: Math.max(1, Number(url.searchParams.get("page")) || 1),
    pageSize: Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 12)),
  });

  return ok(data);
}

export async function POST(request: Request) {
  const session = await requirePermission(request, "content:edit");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  const ids = normalizeIds(body.ids ?? (body.id !== undefined ? [body.id] : []));
  if (!ids.length) return fail("请选择要修改的工作流");

  const isPublic = typeof body.is_public === "boolean" ? body.is_public : undefined;
  const isOfficial = typeof body.is_official === "boolean" ? body.is_official : undefined;
  if (isPublic === undefined && isOfficial === undefined) return fail("没有需要修改的开关");

  try {
    const result = await updateWorkflowFlags(String(session.id), { ids, isPublic, isOfficial });
    return ok(result);
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "更新失败");
  }
}
