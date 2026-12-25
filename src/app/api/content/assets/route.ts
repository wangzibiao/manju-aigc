import { getSessionUser, unauthorized } from "@/server/auth";
import {
  listEnabledAssets,
  recordAssetUsage,
  type AssetType,
} from "@/server/content-assets";

export const dynamic = "force-dynamic";

const TYPE_VALUES = new Set<AssetType>(["image", "video", "audio", "script"]);

function ok<T>(data: T): Response {
  return Response.json({ code: 0, message: "ok", data });
}

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const typeParam = url.searchParams.get("type") ?? "image";
  const type = TYPE_VALUES.has(typeParam as AssetType) ? (typeParam as AssetType) : "image";
  const limit = Math.min(60, Math.max(1, Number(url.searchParams.get("limit")) || 24));

  const items = await listEnabledAssets(type, limit);
  return ok(
    items.map((item) => ({
      id: item.id,
      title: item.title,
      type: item.type,
      category: item.category,
      url: item.url,
      tags: item.tags,
      sort: item.sort,
    })),
  );
}

export async function POST(request: Request) {
  const user = await getSessionUser(request);
  if (!user) return unauthorized();

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) return fail("素材 ID 错误");
  const projectId = Number(body.projectId) || 0;

  const result = await recordAssetUsage(id, projectId);
  if (!result) return fail("素材不存在或已停用", 404);
  return ok(result);
}
