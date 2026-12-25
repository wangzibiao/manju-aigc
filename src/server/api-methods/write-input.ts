import { isApiMethodBillingMode } from "@/lib/api-method-catalog";
import {
  parseBillingDynamicRulesInput,
  parseBillingPriceTiersInput,
  summarizeBillingDynamicRules,
  summarizeBillingPriceTiers,
} from "@/server/billing-dynamic";
import {
  parseMethodPriceRulesInput,
  summarizeMethodPricing,
  type MethodPriceRules,
} from "@/server/method-pricing";

import {
  apiMethodError,
  type ApiMethodAdminItem,
  type ApiMethodPatch,
  type ApiMethodRouteInput,
} from "./store";

export function parseRoutesValue(value: unknown): ApiMethodRouteInput[] | null {
  if (value === null) return null;
  if (!Array.isArray(value)) throw apiMethodError("routes 必须是数组");
  return value.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw apiMethodError(`第 ${index + 1} 条路由格式不正确`);
    }
    const record = item as Record<string, unknown>;
    const configId = Number(record.configId);
    if (!Number.isInteger(configId) || configId <= 0) {
      throw apiMethodError(`第 ${index + 1} 条路由的接口配置 ID 不合法`);
    }
    const route: ApiMethodRouteInput = { configId };
    if (record.priority !== undefined) {
      const priority = Number(record.priority);
      if (!Number.isInteger(priority) || Math.abs(priority) > 100000) {
        throw apiMethodError(`第 ${index + 1} 条路由的优先级必须是整数`);
      }
      route.priority = priority;
    }
    if (record.weight !== undefined) {
      const weight = Number(record.weight);
      if (!Number.isInteger(weight) || weight <= 0 || weight > 10000) {
        throw apiMethodError(`第 ${index + 1} 条路由的权重必须是 1-10000 的整数`);
      }
      route.weight = weight;
    }
    if (record.enabled !== undefined) route.enabled = record.enabled !== false;
    return route;
  });
}

export function parseSchemaValue(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw apiMethodError(`${label} 必须是 JSON 对象`);
  }
  return value as Record<string, unknown>;
}

export function parsePricingFields(body: Record<string, unknown>) {
  return {
    priceTiers:
      body.priceTiers === undefined ? undefined : parseBillingPriceTiersInput(body.priceTiers),
    priceRules:
      body.priceRules === undefined ? undefined : parseMethodPriceRulesInput(body.priceRules),
    dynamicRules:
      body.dynamicRules === undefined ? undefined : parseBillingDynamicRulesInput(body.dynamicRules),
  };
}

export function parseApiMethodPatchBody(body: Record<string, unknown>): ApiMethodPatch {
  const patch: ApiMethodPatch = {};
  if (body.enabled !== undefined || body.status !== undefined) {
    const enabled =
      typeof body.enabled === "boolean" ? body.enabled : Number(body.status) === 1;
    patch.status = enabled ? 1 : 0;
  }
  if (body.point !== undefined) {
    const point = Number(body.point);
    if (!Number.isInteger(point) || point < 0) throw apiMethodError("点数必须是非负整数");
    patch.point = Math.min(point, 1_000_000);
  }
  if (body.billingMode !== undefined) {
    if (!isApiMethodBillingMode(body.billingMode)) throw apiMethodError("计费方式不合法");
    patch.billingMode = body.billingMode;
  }
  if (body.priceTiers !== undefined) {
    patch.priceTiers = parseBillingPriceTiersInput(body.priceTiers);
  }
  if (body.priceRules !== undefined) {
    patch.priceRules = parseMethodPriceRulesInput(body.priceRules);
  }
  if (body.dynamicRules !== undefined) {
    patch.dynamicRules = parseBillingDynamicRulesInput(body.dynamicRules);
  }
  if (body.unit !== undefined) {
    const unit = String(body.unit ?? "").trim();
    if (!unit || unit.length > 16) throw apiMethodError("计费单位不能为空且不超过 16 个字符");
    patch.unit = unit;
  }
  if (body.qps !== undefined) {
    const qps = Number(body.qps);
    if (!Number.isInteger(qps) || qps < 0) throw apiMethodError("QPS 必须是非负整数");
    patch.qps = Math.min(qps, 10_000);
  }
  if (body.provider !== undefined) {
    const provider = String(body.provider ?? "").trim();
    if (provider.length > 64) throw apiMethodError("服务商标识不能超过 64 个字符");
    patch.provider = provider;
  }
  if (body.apiConfigId !== undefined) {
    if (body.apiConfigId === null || body.apiConfigId === "") {
      patch.apiConfigId = null;
    } else {
      const configId = Number(body.apiConfigId);
      if (!Number.isInteger(configId) || configId <= 0) {
        throw apiMethodError("接口配置 ID 不合法");
      }
      patch.apiConfigId = configId;
    }
  }
  if (body.routes !== undefined) {
    patch.routes = parseRoutesValue(body.routes);
  }
  if (body.name !== undefined) {
    const name = String(body.name ?? "").trim();
    if (!name || name.length > 128) throw apiMethodError("接口方法名称不能为空且不超过 128 个字符");
    patch.name = name;
  }
  if (body.category !== undefined) {
    const category = String(body.category ?? "").trim();
    if (category.length > 64) throw apiMethodError("分类不能超过 64 个字符");
    patch.category = category;
  }
  if (body.description !== undefined) {
    const description = String(body.description ?? "").trim();
    if (description.length > 2000) throw apiMethodError("描述不能超过 2000 个字符");
    patch.description = description;
  }
  if (body.content !== undefined) {
    const content = String(body.content ?? "").trim();
    if (content.length > 4000) throw apiMethodError("调用说明不能超过 4000 个字符");
    patch.content = content;
  }
  if (body.sort !== undefined) {
    const sort = Number(body.sort);
    if (!Number.isInteger(sort)) throw apiMethodError("排序值必须是整数");
    patch.sort = sort;
  }
  if (body.requestSchema !== undefined) {
    patch.requestSchema = parseSchemaValue(body.requestSchema, "requestSchema");
  }
  if (body.responseSchema !== undefined) {
    patch.responseSchema = parseSchemaValue(body.responseSchema, "responseSchema");
  }
  return patch;
}

export function pricingAuditFields(item: {
  priceTiers: Record<string, number>;
  priceRules: MethodPriceRules;
  dynamicRules: Parameters<typeof summarizeBillingDynamicRules>[0];
  billingMode: Parameters<typeof summarizeMethodPricing>[0]["mode"];
  point: number;
  unit: string;
}) {
  return {
    billingMode: item.billingMode,
    point: item.point,
    unit: item.unit,
    priceTiers: item.priceTiers,
    priceRules: item.priceRules,
    priceTierSummary: summarizeBillingPriceTiers(item.point, item.priceTiers),
    dynamicSummary: summarizeBillingDynamicRules(item.dynamicRules),
    pricingSummary: summarizeMethodPricing({
      key: "",
      mode: item.billingMode,
      unit: item.unit,
      point: item.point,
      priceTiers: item.priceTiers,
      priceRules: item.priceRules,
      dynamicRules: item.dynamicRules,
    }),
  };
}

export function methodAuditSnapshot(item: ApiMethodAdminItem) {
  return {
    name: item.name,
    status: item.status,
    ...pricingAuditFields(item),
    qps: item.qps,
    provider: item.provider,
    apiConfigId: item.apiConfigId,
    routes: item.routes.map((route) => ({
      configId: route.configId,
      priority: route.priority,
      weight: route.weight,
      enabled: route.enabled,
    })),
  };
}
