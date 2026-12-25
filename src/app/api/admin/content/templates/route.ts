import { requirePermission } from "@/server/rbac";
import {
  applyTemplateAction,
  createTemplate,
  listTemplates,
  updateTemplate,
  type TemplateAction,
  type TemplateStatus,
} from "@/server/content-templates";

export const dynamic = "force-dynamic";

const STATUS_VALUES = new Set<TemplateStatus>(["draft", "published", "offline"]);
const ACTIONS = new Set<TemplateAction>(["publish", "offline", "remove"]);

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
    if (result.length >= 100) break;
  }
  return result;
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "content:view");
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  const statusParam = url.searchParams.get("status") ?? "all";
  const data = await listTemplates({
    status: STATUS_VALUES.has(statusParam as TemplateStatus)
      ? (statusParam as TemplateStatus)
      : "all",
    keyword: (url.searchParams.get("keyword") ?? "").trim(),
    page: Math.max(1, Number(url.searchParams.get("page")) || 1),
    pageSize: Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 10)),
  });

  return ok(data);
}

export async function POST(request: Request) {
  const session = await requirePermission(request, "content:edit");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  const action = body.action;
  const payload = {
    title: typeof body.title === "string" ? body.title : "",
    subtitle: typeof body.subtitle === "string" ? body.subtitle : "",
    category: typeof body.category === "string" ? body.category : "",
    coverUrl: typeof body.coverUrl === "string" ? body.coverUrl : "",
    remoteProjectId: Number(body.remoteProjectId) || 0,
    sort: Number(body.sort) || 0,
  };

  if (action === "create") {
    if (!payload.title.trim()) return fail("请填写模板名称");
    if (!payload.remoteProjectId) return fail("请填写有效的漫剧模板 ID");
    const result = await createTemplate(String(session.id), payload);
    return ok(result);
  }

  if (action === "update") {
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) return fail("模板 ID 错误");
    const result = await updateTemplate(String(session.id), id, payload);
    return ok(result);
  }

  if (typeof action === "string" && ACTIONS.has(action as TemplateAction)) {
    const ids = normalizeIds(body.ids);
    if (!ids.length) return fail("请选择要处理的模板");
    const result = await applyTemplateAction(String(session.id), {
      action: action as TemplateAction,
      ids,
    });
    return ok(result);
  }

  return fail("不支持的操作");
}
