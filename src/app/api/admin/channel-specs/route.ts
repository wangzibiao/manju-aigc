import { ChannelSpecError } from "@/lib/channel-specs";
import { listChannelSpecs, saveChannelSpec } from "@/server/channel-specs";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "content:view");
  if (session instanceof Response) return session;
  try {
    const items = await listChannelSpecs();
    return Response.json({ code: 0, message: "ok", data: { items } });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "渠道规格读取失败", 502);
  }
}

export async function PATCH(request: Request) {
  const session = await requirePermission(request, "content:edit");
  if (session instanceof Response) return session;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");
  const id = typeof body.id === "string" ? body.id.trim() : "";
  if (!id) return fail("缺少渠道标识");
  const patch =
    body.patch && typeof body.patch === "object" && !Array.isArray(body.patch)
      ? body.patch
      : null;
  if (!patch) return fail("缺少渠道配置");

  try {
    const item = await saveChannelSpec(id, patch);
    return Response.json({ code: 0, message: "ok", data: item });
  } catch (cause) {
    if (cause instanceof ChannelSpecError) return fail(cause.message);
    return fail(cause instanceof Error ? cause.message : "渠道规格保存失败", 502);
  }
}
