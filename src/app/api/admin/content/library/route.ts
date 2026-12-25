import { requirePermission } from "@/server/rbac";
import {
  applyEditorialAction,
  createEditorial,
  listEditorial,
  updateEditorial,
  type EditorialAction,
  type EditorialKind,
  type EditorialStatus,
} from "@/server/content-workflow";

export const dynamic = "force-dynamic";

const STATUS_VALUES = new Set<EditorialStatus>(["draft", "pending", "approved", "offline"]);
const KIND_VALUES = new Set<EditorialKind>(["comic", "video", "image"]);
const ACTIONS = new Set<EditorialAction>([
  "submit",
  "approve",
  "reject",
  "offline",
  "publish",
  "remove",
]);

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

function readPayload(body: Record<string, unknown>) {
  const kind = body.kind as EditorialKind;
  return {
    kind,
    title: typeof body.title === "string" ? body.title : "",
    category: typeof body.category === "string" ? body.category : "",
    mediaType: (kind === "image" ? "image" : "video") as "image" | "video",
    coverUrl: typeof body.coverUrl === "string" ? body.coverUrl : "",
    author: typeof body.author === "string" ? body.author : "",
    description: typeof body.description === "string" ? body.description : "",
    prompt: typeof body.prompt === "string" ? body.prompt : "",
    tags: Array.isArray(body.tags) ? body.tags.map((tag) => String(tag)) : [],
    sort: Number(body.sort) || 0,
    comicProjectId: kind === "comic" ? Math.max(0, Math.trunc(Number(body.comicProjectId) || 0)) : 0,
  };
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "content:view");
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  const statusParam = url.searchParams.get("status") ?? "all";
  const kindParam = url.searchParams.get("kind") ?? "all";

  const data = await listEditorial({
    status: STATUS_VALUES.has(statusParam as EditorialStatus)
      ? (statusParam as EditorialStatus)
      : "all",
    kind: KIND_VALUES.has(kindParam as EditorialKind) ? (kindParam as EditorialKind) : "all",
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

  if (action === "create") {
    if (!KIND_VALUES.has(body.kind as EditorialKind)) return fail("内容类型错误");
    const payload = readPayload(body);
    if (!payload.title.trim()) return fail("请填写内容标题");
    if (payload.kind !== "comic" && !payload.prompt.trim()) return fail("请填写提示词");
    const result = await createEditorial(String(session.id), payload);
    return ok(result);
  }

  if (action === "update") {
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) return fail("内容 ID 错误");
    if (!KIND_VALUES.has(body.kind as EditorialKind)) return fail("内容类型错误");
    const payload = readPayload(body);
    if (!payload.title.trim()) return fail("请填写内容标题");
    if (payload.kind !== "comic" && !payload.prompt.trim()) return fail("请填写提示词");
    const result = await updateEditorial(String(session.id), id, payload);
    return ok(result);
  }

  if (typeof action === "string" && ACTIONS.has(action as EditorialAction)) {
    const ids = normalizeIds(body.ids);
    if (!ids.length) return fail("请选择要处理的内容");
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (action === "reject" && !reason) return fail("请填写驳回原因");

    const result = await applyEditorialAction(String(session.id), {
      action: action as EditorialAction,
      ids,
      reason,
    });
    return ok(result);
  }

  return fail("不支持的操作");
}
