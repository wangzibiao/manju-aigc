import {
  isApiMethodBillingMode,
  isApiMethodType,
  type ApiMethodBillingMode,
  type ApiMethodType,
} from "@/lib/api-method-catalog";
import { saveBillingWriteSet } from "@/server/api-methods/billing-save";
import {
  emptyObservabilityStat,
  getApiObservabilityStats,
} from "@/server/api-methods/observability";
import {
  createApiMethod,
  deleteApiMethod,
  getApiMethodAdminById,
  getApiMethodById,
  listApiMethodsAdminWithOptions,
} from "@/server/api-methods/store";
import {
  parseApiMethodPatchBody,
  parsePricingFields,
  parseRoutesValue,
  parseSchemaValue,
} from "@/server/api-methods/write-input";
import { recordAudit } from "@/server/audit";
import { requireAnyPermission, requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

export async function GET(request: Request) {
  const session = await requireAnyPermission(request, ["openapi:manage", "trade:config"]);
  if (session instanceof Response) return session;

  try {
    const url = new URL(request.url);
    const days = Number(url.searchParams.get("days") ?? 30);
    const [payload, observability] = await Promise.all([
      listApiMethodsAdminWithOptions(),
      getApiObservabilityStats(days),
    ]);
    const items = payload.items.map((item) => ({
      ...item,
      stats: observability.byMethod[item.key] ?? emptyObservabilityStat(),
    }));
    return Response.json({
      code: 0,
      message: "ok",
      data: { ...payload, items, statsDays: observability.days },
    });
  } catch (error) {
    return fail(error instanceof Error ? error.message : "接口方法加载失败", 502);
  }
}

export async function POST(request: Request) {
  const session = await requirePermission(request, "openapi:manage");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  try {
    const key = String(body.key ?? "").trim().toLowerCase();
    if (!key) return fail("缺少方法标识 key");
    const name = String(body.name ?? "").trim();
    if (!name) return fail("缺少方法名称 name");
    if (!isApiMethodType(body.type)) return fail("接口方法类型不合法");
    const type: ApiMethodType = body.type as ApiMethodType;
    let billingMode: ApiMethodBillingMode | undefined;
    if (body.billingMode !== undefined) {
      if (!isApiMethodBillingMode(body.billingMode)) return fail("计费方式不合法");
      billingMode = body.billingMode;
    }
    let point: number | undefined;
    if (body.point !== undefined) {
      const parsed = Number(body.point);
      if (!Number.isInteger(parsed) || parsed < 0) return fail("点数必须是非负整数");
      point = Math.min(parsed, 1_000_000);
    }
    let qps: number | undefined;
    if (body.qps !== undefined) {
      const parsed = Number(body.qps);
      if (!Number.isInteger(parsed) || parsed < 0) return fail("QPS 必须是非负整数");
      qps = Math.min(parsed, 10_000);
    }
    let sort: number | undefined;
    if (body.sort !== undefined) {
      const parsed = Number(body.sort);
      if (!Number.isInteger(parsed)) return fail("排序值必须是整数");
      sort = parsed;
    }
    const routes = body.routes === undefined ? [] : parseRoutesValue(body.routes);
    const pricing = parsePricingFields(body);
    const item = await createApiMethod({
      key,
      name,
      category: body.category === undefined ? undefined : String(body.category ?? "").trim(),
      description:
        body.description === undefined ? undefined : String(body.description ?? "").trim(),
      type,
      capability:
        body.capability === undefined ? undefined : String(body.capability ?? "").trim(),
      billingMode,
      point,
      unit: body.unit === undefined ? undefined : String(body.unit ?? ""),
      priceTiers: pricing.priceTiers,
      priceRules: pricing.priceRules,
      dynamicRules: pricing.dynamicRules,
      qps,
      enabled: body.enabled === true || Number(body.status) === 1,
      sort,
      requestSchema:
        body.requestSchema === undefined
          ? undefined
          : parseSchemaValue(body.requestSchema, "requestSchema"),
      responseSchema:
        body.responseSchema === undefined
          ? undefined
          : parseSchemaValue(body.responseSchema, "responseSchema"),
      content: body.content === undefined ? undefined : String(body.content ?? ""),
      routes: routes ?? [],
    });
    const adminItem = await getApiMethodAdminById(item.id);
    await recordAudit({
      adminId: String(session.id),
      action: "openapi.method.create",
      targetType: "api_method",
      targetId: item.key,
      after: {
        key: item.key,
        name: item.name,
        type: item.type,
        capability: item.capability,
        billingMode: item.billingMode,
        point: item.point,
        unit: item.unit,
        priceTiers: item.priceTiers,
        priceRules: item.priceRules,
        dynamicRules: item.dynamicRules,
        qps: item.qps,
        status: item.status,
        routes: adminItem?.routes.map((route) => ({
          configId: route.configId,
          priority: route.priority,
          enabled: route.enabled,
        })),
      },
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
    });
    return Response.json({ code: 0, message: "ok", data: adminItem ?? item });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 400;
    return fail(error instanceof Error ? error.message : "接口方法创建失败", status);
  }
}

export async function PATCH(request: Request) {
  const session = await requireAnyPermission(request, ["openapi:manage", "trade:config"]);
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");
  if (!session.permissions.includes("openapi:manage")) {
    const pricingKeys = new Set([
      "id",
      "point",
      "billingMode",
      "unit",
      "priceTiers",
      "priceRules",
      "dynamicRules",
    ]);
    if (Object.keys(body).some((key) => !pricingKeys.has(key))) {
      return fail("无权限修改接口方法配置", 403);
    }
  }

  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) return fail("接口方法 ID 不合法");

  let patch: ReturnType<typeof parseApiMethodPatchBody>;
  try {
    patch = parseApiMethodPatchBody(body);
  } catch (error) {
    const status = (error as { status?: number }).status ?? 400;
    return fail(error instanceof Error ? error.message : "参数不合法", status);
  }
  if (Object.keys(patch).length === 0) return fail("请提供要更新的字段");

  try {
    const result = await saveBillingWriteSet({
      adminId: String(session.id),
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
      methodId: id,
      patch,
      auditAction: "openapi.method.update",
    });
    if (!result.method) return fail("接口方法不存在", 404);
    return Response.json({ code: 0, message: "ok", data: result.method });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 400;
    return fail(error instanceof Error ? error.message : "接口方法更新失败", status);
  }
}

export async function DELETE(request: Request) {
  const session = await requirePermission(request, "openapi:manage");
  if (session instanceof Response) return session;

  try {
    const url = new URL(request.url);
    let id = Number(url.searchParams.get("id") ?? 0);
    if (!id) {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      id = Number(body?.id ?? 0);
    }
    if (!Number.isInteger(id) || id <= 0) return fail("接口方法 ID 不合法");
    const before = await getApiMethodById(id);
    if (!before) return fail("接口方法不存在", 404);
    const result = await deleteApiMethod(id);
    await recordAudit({
      adminId: String(session.id),
      action: "openapi.method.delete",
      targetType: "api_method",
      targetId: before.key,
      before: {
        key: before.key,
        name: before.name,
        type: before.type,
        syncSource: before.syncSource,
      },
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
    });
    return Response.json({ code: 0, message: "ok", data: result });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 400;
    return fail(error instanceof Error ? error.message : "接口方法删除失败", status);
  }
}
