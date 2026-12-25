import { recordAudit } from "@/server/audit";
import {
  applyChannelCostUpdate,
  prepareChannelCostUpdate,
  type ChannelCostUpdatePlan,
} from "@/server/billing";
import {
  costPricingInputOf,
  readCostPricing,
  summarizeCostPricing,
} from "@/server/cost-pricing";
import { db } from "@/server/db";

import {
  apiMethodError,
  applyApiMethodUpdate,
  getApiMethodAdminById,
  prepareApiMethodUpdate,
  type ApiMethodAdminItem,
  type ApiMethodPatch,
  type ApiMethodUpdatePlan,
} from "./store";
import { methodAuditSnapshot } from "./write-input";

export type SavedChannelCost = Awaited<ReturnType<typeof applyChannelCostUpdate>>;

export type SaveBillingWriteSetInput = {
  adminId: string;
  ip?: string;
  methodId?: number;
  patch?: ApiMethodPatch;
  channelCosts?: unknown[];
  auditAction?: string;
};

export type SaveBillingWriteSetResult = {
  method: ApiMethodAdminItem | null;
  channels: SavedChannelCost[];
};

function channelCostInputOf(value: unknown, index: number): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw apiMethodError(`第 ${index + 1} 项上游渠道成本格式不正确`);
  }
  return value as Record<string, unknown>;
}

/**
 * 统一写侧保存链路：计费项扣点/路由、上游渠道成本在同一个数据库事务内提交，
 * 全部校验通过后才落库，并在提交后写入一条汇总审计记录。
 */
export async function saveBillingWriteSet(
  input: SaveBillingWriteSetInput,
): Promise<SaveBillingWriteSetResult> {
  const patch =
    input.patch && Object.keys(input.patch).length > 0 ? input.patch : undefined;
  const channelCosts = (input.channelCosts ?? []).map(channelCostInputOf);
  if (!patch && channelCosts.length === 0) {
    throw apiMethodError("请提供要更新的内容");
  }

  let beforeMethod: ApiMethodAdminItem | null = null;
  let methodPlan: ApiMethodUpdatePlan | null = null;
  if (patch) {
    if (
      input.methodId === undefined ||
      !Number.isInteger(input.methodId) ||
      input.methodId <= 0
    ) {
      throw apiMethodError("接口方法 ID 不合法");
    }
    beforeMethod = await getApiMethodAdminById(input.methodId);
    if (!beforeMethod) throw apiMethodError("接口方法不存在", 404);
    methodPlan = await prepareApiMethodUpdate(input.methodId, patch);
  }

  const channelPlans: ChannelCostUpdatePlan[] = [];
  for (const raw of channelCosts) {
    channelPlans.push(await prepareChannelCostUpdate(raw));
  }

  const channels = await db.transaction(async (tx) => {
    if (methodPlan) await applyApiMethodUpdate(tx, methodPlan);
    const saved: SavedChannelCost[] = [];
    for (const plan of channelPlans) {
      saved.push(await applyChannelCostUpdate(tx, plan));
    }
    return saved;
  });

  const method =
    methodPlan && input.methodId !== undefined
      ? await getApiMethodAdminById(input.methodId)
      : null;
  if (methodPlan && !method) throw apiMethodError("接口方法不存在", 404);

  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  if (beforeMethod && method) {
    const beforeSnapshot = methodAuditSnapshot(beforeMethod);
    const afterSnapshot = methodAuditSnapshot(method);
    if (input.auditAction === "openapi.method.update" && channelPlans.length === 0) {
      Object.assign(before, beforeSnapshot);
      Object.assign(after, afterSnapshot);
    } else {
      before.method = beforeSnapshot;
      after.method = afterSnapshot;
    }
  }
  if (channelPlans.length > 0) {
    before.channelCosts = channelPlans.map((plan) => ({
      configId: plan.configId,
      params: plan.beforeParams,
      summary: summarizeCostPricing(readCostPricing(plan.beforeParams)),
    }));
    after.channelCosts = channelPlans.map((plan) => ({
      configId: plan.configId,
      pricing: costPricingInputOf(plan.pricing),
      params: plan.nextParams,
      summary: plan.summary,
    }));
  }

  await recordAudit({
    adminId: input.adminId,
    action: input.auditAction ?? "billing.write_set.save",
    targetType: method ? "api_method" : "api_config",
    targetId: method
      ? method.key
      : channelPlans.map((plan) => plan.configId).join(","),
    before,
    after,
    ip: input.ip,
  });

  return { method, channels };
}
