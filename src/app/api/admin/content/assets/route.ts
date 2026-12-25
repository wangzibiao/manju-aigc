import { requirePermission } from "@/server/rbac";
import {
  applyAssetAction,
  createAsset,
  listAssets,
  updateAsset,
  type AssetAction,
  type AssetInput,
  type AssetStatus,
  type AssetType,
} from "@/server/content-assets";

export const dynamic = "force-dynamic";

const STATUS_VALUES = new Set<AssetStatus>(["enabled", "disabled"]);
const TYPE_VALUES = new Set<AssetType>(["image", "video", "audio", "script"]);
const ACTIONS = new Set<AssetAction>(["enable", "disable", "remove"]);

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

function normalizeTags(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item)).slice(0, 8);
  if (typeof value === "string") {
    return value
      .split(/[,，、\s]+/)
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 8);
  }
  return [];
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "content:view");
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  const statusParam = url.searchParams.get("status") ?? "all";
  const typeParam = url.searchParams.get("type") ?? "all";
  const data = await listAssets({
    status: STATUS_VALUES.has(statusParam as AssetStatus) ? (statusParam as AssetStatus) : "all",
    type: TYPE_VALUES.has(typeParam as AssetType) ? (typeParam as AssetType) : "all",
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
  const payload: Partial<AssetInput> = {
    title: typeof body.title === "string" ? body.title : "",
    type: TYPE_VALUES.has(body.type as AssetType) ? (body.type as AssetType) : "image",
    category: typeof body.category === "string" ? body.category : "",
    url: typeof body.url === "string" ? body.url : "",
    tags: normalizeTags(body.tags),
    sort: Number(body.sort) || 0,
  };

  if (action === "create") {
    if (!payload.title?.trim()) return fail("请填写素材名称");
    if (!payload.url?.trim()) return fail("请填写素材地址");
    const result = await createAsset(String(session.id), payload);
    return ok(result);
  }

  if (action === "update") {
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) return fail("素材 ID 错误");
    const result = await updateAsset(String(session.id), id, payload);
    return ok(result);
  }

  if (typeof action === "string" && ACTIONS.has(action as AssetAction)) {
    const ids = normalizeIds(body.ids);
    if (!ids.length) return fail("请选择要处理的素材");
    const result = await applyAssetAction(String(session.id), {
      action: action as AssetAction,
      ids,
    });
    return ok(result);
  }

  return fail("不支持的操作");
}
