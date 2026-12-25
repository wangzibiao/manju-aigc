import { saveBillingWriteSet } from "@/server/api-methods/billing-save";
import { parseApiMethodPatchBody } from "@/server/api-methods/write-input";
import { requireAnyPermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

const PRICING_KEYS = new Set([
  "id",
  "point",
  "billingMode",
  "unit",
  "priceTiers",
  "priceRules",
  "dynamicRules",
]);

export async function PUT(request: Request) {
  const session = await requireAnyPermission(request, ["openapi:manage", "trade:config"]);
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail("请求体格式错误");

  try {
    const patch = parseApiMethodPatchBody(body);
    let channelCosts: unknown[] = [];
    if (body.channelCosts !== undefined) {
      if (!Array.isArray(body.channelCosts)) return fail("channelCosts 必须是数组");
      channelCosts = body.channelCosts;
    }
    const hasMethodChanges = Object.keys(patch).length > 0;
    if (!hasMethodChanges && channelCosts.length === 0) return fail("请提供要更新的内容");

    const hasManage = session.permissions.includes("openapi:manage");
    const hasCost = session.permissions.includes("trade:config");
    if (
      !hasManage &&
      hasMethodChanges &&
      Object.keys(patch).some((key) => !PRICING_KEYS.has(key))
    ) {
      return fail("无权限修改接口方法配置", 403);
    }
    if (channelCosts.length > 0 && !hasCost) {
      return fail("无权限修改上游渠道成本", 403);
    }

    let methodId: number | undefined;
    if (hasMethodChanges) {
      methodId = Number(body.id);
      if (!Number.isInteger(methodId) || methodId <= 0) return fail("接口方法 ID 不合法");
    }

    const data = await saveBillingWriteSet({
      adminId: String(session.id),
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
      methodId,
      patch: hasMethodChanges ? patch : undefined,
      channelCosts,
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 400;
    return fail(error instanceof Error ? error.message : "保存计费配置失败", status);
  }
}
