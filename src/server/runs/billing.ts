import { and, asc, eq, sql } from "drizzle-orm";

import {
  defaultBillingDynamicRules,
  describeBillingSettlement,
  normalizeBillingDynamicRules,
  prechargeBillingPoints,
  settleBillingPoints,
  type BillingDynamicRules,
  type BillingUsageSummary,
} from "@/server/billing-dynamic";
import { db } from "@/server/db";
import { pointLogs, runSteps, runs } from "@/server/db/schema";
import { PlatformError } from "@/server/platform-error";
import { adjustUserPointsTx } from "@/server/user-store";

const CHARGE_SCENE = "run_charge";
const REFUND_SCENE = "run_refund";

function chargeKey(stepId: number, attempt: number): string {
  return `run-step-${stepId}-a${attempt}-charge`;
}

function refundKey(stepId: number, attempt: number): string {
  return `run-step-${stepId}-a${attempt}-refund`;
}

function settleKey(stepId: number, attempt: number): string {
  return `run-step-${stepId}-a${attempt}-settle`;
}

type StepPricing = {
  basePoints: number;
  dynamicRules: BillingDynamicRules;
};

function stepPricingOf(step: typeof runSteps.$inferSelect): StepPricing {
  const snapshot =
    step.priceSnapshot && typeof step.priceSnapshot === "object" && !Array.isArray(step.priceSnapshot)
      ? (step.priceSnapshot as Record<string, unknown>)
      : {};
  const snapshotPoints = Number(snapshot.points);
  const basePoints =
    Number.isFinite(snapshotPoints) && snapshotPoints >= 0
      ? Math.round(snapshotPoints)
      : Math.max(0, step.estimatedPoints);
  return {
    basePoints,
    dynamicRules: normalizeBillingDynamicRules(snapshot.dynamicRules ?? defaultBillingDynamicRules()),
  };
}

/**
 * Step 开始时预扣点数；幂等（step 已被扣过则跳过），流水写入 point_logs。
 * 返回本次实际扣减点数，0 表示免费或已扣过。
 */
export async function chargeStep(
  userId: number,
  runId: number,
  stepId: number,
): Promise<number> {
  return db.transaction(async (tx) => {
    const [step] = await tx
      .select()
      .from(runSteps)
      .where(and(eq(runSteps.id, stepId), eq(runSteps.runId, runId)))
      .for("update")
      .limit(1);
    if (!step) throw new PlatformError("RUN_NOT_FOUND", "运行步骤不存在", 404);
    if (step.chargedPoints > 0) return 0;
    const pricing = stepPricingOf(step);
    const calculation = prechargeBillingPoints(
      pricing.basePoints,
      pricing.dynamicRules,
      step.startedAt ?? new Date(),
    );
    const amount = calculation.points;
    if (amount === 0) return 0;
    const peakDetail = calculation.isPeak
      ? `（峰时 ×${calculation.peakFactor}，预扣 ${amount} 点）`
      : "";

    try {
      await adjustUserPointsTx(tx, {
        userId,
        points: -amount,
        scene: CHARGE_SCENE,
        refType: "run_step",
        refId: String(step.id),
        remark: `运行步骤预扣（${step.stepKey}）${peakDetail}`,
        entryType: "charge",
        runId,
        runStepId: step.id,
        idempotencyKey: chargeKey(step.id, step.attempt),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "点数余额不足";
      throw new PlatformError("INSUFFICIENT_POINTS", message, 402);
    }

    await tx
      .update(runSteps)
      .set({ chargedPoints: amount, updateTime: new Date() })
      .where(eq(runSteps.id, step.id));
    await tx
      .update(runs)
      .set({
        actualPoints: sql`${runs.actualPoints} + ${amount}`,
        updateTime: new Date(),
      })
      .where(eq(runs.id, runId));
    return amount;
  });
}

/**
 * Step 失败/取消时退回本尝试已扣点数；幂等，已退过或未扣过则跳过。
 * 返回本次退回点数。
 */
export async function refundStep(
  userId: number,
  runId: number,
  stepId: number,
): Promise<number> {
  return db.transaction(async (tx) => {
    const [step] = await tx
      .select()
      .from(runSteps)
      .where(and(eq(runSteps.id, stepId), eq(runSteps.runId, runId)))
      .for("update")
      .limit(1);
    if (!step) throw new PlatformError("RUN_NOT_FOUND", "运行步骤不存在", 404);
    if (step.chargedPoints <= 0 || step.refundedPoints > 0) return 0;
    const amount = step.chargedPoints;

    await adjustUserPointsTx(tx, {
      userId,
      points: amount,
      scene: REFUND_SCENE,
      refType: "run_step",
      refId: String(step.id),
      remark: `运行步骤退回（${step.stepKey}）`,
      entryType: "refund",
      runId,
      runStepId: step.id,
      idempotencyKey: refundKey(step.id, step.attempt),
    });

    await tx
      .update(runSteps)
      .set({ refundedPoints: amount, updateTime: new Date() })
      .where(eq(runSteps.id, step.id));
    await tx
      .update(runs)
      .set({
        actualPoints: sql`greatest(${runs.actualPoints} - ${amount}, 0)`,
        updateTime: new Date(),
      })
      .where(eq(runs.id, runId));
    return amount;
  });
}

/**
 * Step 成功后按实际用量结算：缓存命中部分按倍率退差，实扣不超过预扣。
 * 幂等，已结算或未预扣则跳过；返回本次退回点数。
 */
export async function settleStep(
  userId: number,
  runId: number,
  stepId: number,
  usage?: BillingUsageSummary | null,
  at?: Date,
): Promise<number> {
  return db.transaction(async (tx) => {
    const [step] = await tx
      .select()
      .from(runSteps)
      .where(and(eq(runSteps.id, stepId), eq(runSteps.runId, runId)))
      .for("update")
      .limit(1);
    if (!step) throw new PlatformError("RUN_NOT_FOUND", "运行步骤不存在", 404);
    if (step.chargedPoints <= 0 || step.refundedPoints > 0) return 0;
    const pricing = stepPricingOf(step);
    const calculation = settleBillingPoints({
      basePoints: pricing.basePoints,
      rules: pricing.dynamicRules,
      at: step.startedAt ?? at ?? new Date(),
      usage,
      prechargedPoints: step.chargedPoints,
    });
    const finalPoints = Math.min(step.chargedPoints, calculation.points);
    const diff = step.chargedPoints - finalPoints;
    if (diff <= 0) return 0;

    const detail = describeBillingSettlement(
      { ...calculation, points: finalPoints },
      step.chargedPoints,
    );
    await adjustUserPointsTx(tx, {
      userId,
      points: diff,
      scene: REFUND_SCENE,
      refType: "run_step",
      refId: String(step.id),
      remark: `运行步骤结算退差（${step.stepKey}） · ${detail}`,
      entryType: "refund",
      runId,
      runStepId: step.id,
      idempotencyKey: settleKey(step.id, step.attempt),
    });
    await tx
      .update(runSteps)
      .set({ chargedPoints: finalPoints, updateTime: new Date() })
      .where(eq(runSteps.id, step.id));
    await tx
      .update(runs)
      .set({
        actualPoints: sql`greatest(${runs.actualPoints} - ${diff}, 0)`,
        updateTime: new Date(),
      })
      .where(eq(runs.id, runId));
    return diff;
  });
}

export type RunLedgerEntry = {
  id: number;
  entryType: string;
  points: number;
  balance: number;
  scene: string;
  runStepId: number | null;
  remark: string;
  createTime: string;
};

export async function getRunLedger(userId: number, runId: number): Promise<RunLedgerEntry[]> {
  const rows = await db
    .select()
    .from(pointLogs)
    .where(and(eq(pointLogs.userId, userId), eq(pointLogs.runId, runId)))
    .orderBy(asc(pointLogs.id));
  return rows.map((row) => ({
    id: row.id,
    entryType: row.entryType,
    points: row.points,
    balance: row.balance,
    scene: row.scene,
    runStepId: row.runStepId,
    remark: row.remark,
    createTime: row.createTime.toISOString(),
  }));
}
