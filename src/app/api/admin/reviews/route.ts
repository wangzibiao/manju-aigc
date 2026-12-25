import {
  applyReview,
  listReviews,
  type ReviewAction,
  type ReviewStatus,
  type TargetType,
} from "@/server/reviews";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

const STATUS_VALUES = new Set<ReviewStatus>(["pending", "approved", "rejected"]);
const TYPE_VALUES = new Set<TargetType>(["generation", "submission", "share"]);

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
  const session = await requirePermission(request, "review:view");
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  const typeParam = url.searchParams.get("type") ?? "all";
  const statusParam = url.searchParams.get("status") ?? "all";

  const data = await listReviews({
    type: TYPE_VALUES.has(typeParam as TargetType) ? (typeParam as TargetType) : "all",
    status: STATUS_VALUES.has(statusParam as ReviewStatus) ? (statusParam as ReviewStatus) : "all",
    keyword: (url.searchParams.get("keyword") ?? "").trim(),
    page: Math.max(1, Number(url.searchParams.get("page")) || 1),
    pageSize: Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 10)),
  });

  return ok(data);
}

export async function POST(request: Request) {
  const session = await requirePermission(request, "review:manage");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  const action = body.action;
  if (action !== "approve" && action !== "reject" && action !== "assign") {
    return fail("不支持的审核操作");
  }

  const type = body.type;
  if (!TYPE_VALUES.has(type as TargetType)) return fail("审核类型错误");

  const ids = normalizeIds(body.ids);
  if (!ids.length) return fail("请选择要处理的内容");

  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (action === "reject" && !reason) return fail("请填写驳回原因");

  const result = await applyReview(String(session.id), {
    action: action as ReviewAction,
    type: type as TargetType,
    ids,
    reason,
  });

  return ok(result);
}
