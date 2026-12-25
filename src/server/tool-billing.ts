import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";

import {
  cloneBillingDynamicRules,
  defaultBillingDynamicRules,
  describeBillingSettlement,
  prechargeBillingPoints,
  settleBillingPoints,
  type BillingDynamicRules,
  type BillingUsageSummary,
} from "@/server/billing-dynamic";
import type { ResolvedBilling } from "@/server/billing-points";
import type { CostUsage } from "@/server/cost-pricing";
import {
  describeMethodSettlement,
  prechargeMethodPoints,
  settleMethodPoints,
  type MethodPricing,
} from "@/server/method-pricing";
import { db } from "@/server/db";
import { pointLogs } from "@/server/db/schema";
import { PlatformError } from "@/server/platform-error";
import { adjustUserPoints } from "@/server/user-store";

export type ToolCharge = {
  userId: number;
  tool: string;
  /** 当前净扣点数：预扣后为预扣值，结算后退差为实扣值，失败全退后保持净扣记录。 */
  points: number;
  /** 矩阵基础点数（未叠加动态倍率）。 */
  basePoints: number;
  /** 预扣点数（含峰时倍率）。 */
  prechargedPoints: number;
  chargeKey: string;
  refundKey: string;
  settleRefundKey: string;
  remark: string;
  refType: string;
  refId: string;
  refunded: boolean;
  settled: boolean;
  settledRefundPoints: number;
  dynamicRules: BillingDynamicRules;
  /** 接口方法定价快照；存在时按方法用量预扣与结算。 */
  pricing?: MethodPricing;
  /** 预扣时的用量快照（时长/张数/分辨率等）。 */
  usage?: CostUsage;
  chargedAt: Date;
};

function chargeScene(tool: string): string {
  return `ai:${tool}`.slice(0, 64);
}

function refundScene(tool: string): string {
  return `ai_refund:${tool}`.slice(0, 64);
}

/**
 * 同步工具入口预扣点数：按矩阵动态规则在峰时提高预扣上限。
 * 未配置计费或点数为 0 时返回 null（不扣点）。
 * 余额不足统一转换为 402 PlatformError，便于路由直接透传状态码。
 */
export async function chargeTool(input: {
  userId: number;
  billing?: ResolvedBilling | null;
  refType?: string;
  refId?: string;
  remark?: string;
  at?: Date;
}): Promise<ToolCharge | null> {
  const billing = input.billing;
  if (!billing || billing.points <= 0) return null;

  const rules = billing.dynamicRules
    ? cloneBillingDynamicRules(billing.dynamicRules)
    : defaultBillingDynamicRules();
  const chargedAt = input.at ?? new Date();
  const pricing = billing.pricing;
  const calculation = pricing
    ? prechargeMethodPoints(pricing, billing.usage, chargedAt)
    : prechargeBillingPoints(billing.points, rules, chargedAt);
  const prechargedPoints = calculation.points;
  if (prechargedPoints <= 0) return null;

  const token = randomUUID().replace(/-/g, "");
  const chargeKey = `toolc_${token}`.slice(0, 64);
  const refundKey = `toolr_${token}`.slice(0, 64);
  const settleRefundKey = `toolsr_${token}`.slice(0, 64);
  const remark = input.remark ?? billing.remark ?? `功能消耗 · ${billing.tool}`;
  const chargeRemark = calculation.isPeak
    ? `${remark}（峰时 ×${calculation.peakFactor}，预扣 ${prechargedPoints} 点）`
    : remark;

  try {
    await adjustUserPoints({
      userId: input.userId,
      points: -prechargedPoints,
      scene: chargeScene(billing.tool),
      refType: input.refType ?? "tool",
      refId: input.refId ?? "",
      remark: chargeRemark,
      entryType: "charge",
      idempotencyKey: chargeKey,
    });
  } catch (cause) {
    if (cause instanceof Error && cause.message.includes("点数余额不足")) {
      throw new PlatformError("INSUFFICIENT_POINTS", cause.message, 402);
    }
    throw cause;
  }

  return {
    userId: input.userId,
    tool: billing.tool,
    points: prechargedPoints,
    basePoints: billing.points,
    prechargedPoints,
    chargeKey,
    refundKey,
    settleRefundKey,
    remark,
    refType: input.refType ?? "tool",
    refId: input.refId ?? "",
    refunded: false,
    settled: false,
    settledRefundPoints: 0,
    dynamicRules: rules,
    pricing,
    usage: billing.usage ? { ...billing.usage } : undefined,
    chargedAt,
  };
}

/**
 * 业务成功后按实际用量结算：缓存命中时退回预扣与实扣的差额。
 * 幂等，已结算直接跳过；返回本次退回点数。
 */
export async function settleToolCharge(
  charge: ToolCharge | null | undefined,
  usage?: BillingUsageSummary | null,
  reason?: string,
): Promise<number> {
  if (!charge || charge.settled || charge.refunded || charge.points <= 0) return 0;
  let calculationPoints: number;
  let detail: string;
  if (charge.pricing) {
    const merged: CostUsage = {
      ...charge.usage,
      ...(usage
        ? {
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            cacheHitTokens: usage.cacheHitTokens,
            cacheMissTokens: usage.cacheMissTokens,
            ...(usage.calls > 0 ? { units: usage.calls } : {}),
          }
        : {}),
    };
    const calculation = settleMethodPoints({
      pricing: charge.pricing,
      usage: merged,
      at: charge.chargedAt,
      prechargedPoints: charge.prechargedPoints,
    });
    calculationPoints = calculation.points;
    detail = describeMethodSettlement(calculation, charge.prechargedPoints);
  } else {
    const calculation = settleBillingPoints({
      basePoints: charge.basePoints,
      rules: charge.dynamicRules,
      at: charge.chargedAt,
      usage,
      prechargedPoints: charge.prechargedPoints,
    });
    calculationPoints = calculation.points;
    detail = describeBillingSettlement(calculation, charge.prechargedPoints);
  }
  const finalPoints = Math.min(charge.points, calculationPoints);
  const refundPoints = charge.points - finalPoints;
  charge.settled = true;
  if (refundPoints <= 0) {
    charge.points = finalPoints;
    return 0;
  }

  const suffix = reason ? `（${reason}）` : "";
  await adjustUserPoints({
    userId: charge.userId,
    points: refundPoints,
    scene: refundScene(charge.tool),
    refType: charge.refType,
    refId: charge.refId,
    remark: `${charge.remark}${suffix} · ${detail}`,
    entryType: "refund",
    idempotencyKey: charge.settleRefundKey,
  });
  charge.points = finalPoints;
  charge.settledRefundPoints = refundPoints;
  return refundPoints;
}

/** 退回本次净扣点数（含预扣未结算或已结算后的剩余部分）；幂等，已退过或未扣过则跳过。 */
export async function refundToolCharge(
  charge: ToolCharge | null | undefined,
  reason?: string,
): Promise<number> {
  if (!charge || charge.refunded || charge.points <= 0) return 0;

  const suffix = reason ? `（退回：${reason.slice(0, 120)}）` : "（退回）";
  await adjustUserPoints({
    userId: charge.userId,
    points: charge.points,
    scene: refundScene(charge.tool),
    refType: charge.refType,
    refId: charge.refId,
    remark: `${charge.remark}${suffix}`,
    entryType: "refund",
    idempotencyKey: charge.refundKey,
  });
  charge.refunded = true;
  return charge.points;
}

/** 业务成功后回填关联对象 ID，便于流水追溯；回填失败不影响业务结果。 */
export async function linkToolCharge(
  charge: ToolCharge | null | undefined,
  target: { refType: string; refId: string },
): Promise<void> {
  if (!charge || charge.prechargedPoints <= 0) return;
  charge.refType = target.refType;
  charge.refId = target.refId;
  const keys = [charge.chargeKey];
  if (charge.settledRefundPoints > 0) keys.push(charge.settleRefundKey);
  if (charge.refunded) keys.push(charge.refundKey);
  try {
    for (const key of keys) {
      await db
        .update(pointLogs)
        .set({ refType: target.refType, refId: target.refId })
        .where(and(eq(pointLogs.userId, charge.userId), eq(pointLogs.idempotencyKey, key)));
    }
  } catch {
    // 关联信息仅用于展示，回填失败不回滚已完成的业务。
  }
}
