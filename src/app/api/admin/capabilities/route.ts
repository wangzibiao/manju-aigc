import { CAPABILITY_KINDS, type CapabilityKind } from "@/lib/capability-manifest";
import { requirePermission } from "@/server/rbac";
import {
  getCapabilityRegistryItem,
  listCapabilityRegistry,
  setCapabilityEnabled,
  setCapabilityPoints,
} from "@/server/registry/store";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

function parseKind(value: unknown): CapabilityKind | null {
  return typeof value === "string" && (CAPABILITY_KINDS as readonly string[]).includes(value)
    ? (value as CapabilityKind)
    : null;
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "content:view");
  if (session instanceof Response) return session;

  try {
    const items = await listCapabilityRegistry();
    return Response.json({ code: 0, message: "ok", data: { items } });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "能力注册表读取失败", 502);
  }
}

export async function PATCH(request: Request) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  const kind = parseKind(body.kind);
  const id = String(body.id ?? "").trim();
  if (!kind || !id) return fail("能力类型或标识错误");

  const wantsEnabled = typeof body.enabled === "boolean";
  const wantsPoints = body.points !== undefined;
  if (!wantsEnabled && !wantsPoints) return fail("请提供 enabled 或 points");

  try {
    if (wantsEnabled) {
      const session = await requirePermission(request, "content:edit");
      if (session instanceof Response) return session;
      await setCapabilityEnabled(String(session.id), kind, id, body.enabled as boolean);
    }
    if (wantsPoints) {
      const session = await requirePermission(request, "trade:config");
      if (session instanceof Response) return session;
      await setCapabilityPoints(String(session.id), kind, id, Number(body.points));
    }

    const item = await getCapabilityRegistryItem(kind, id);
    if (!item) return fail("能力未登记", 404);
    return Response.json({ code: 0, message: "ok", data: item });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "能力注册表更新失败");
  }
}
