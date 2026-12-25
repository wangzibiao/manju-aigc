import { and, eq, isNull, lt, or } from "drizzle-orm";

import { db } from "@/server/db";
import { runSteps } from "@/server/db/schema";

/** inline 驱动租约时长：覆盖一次同步驱动及单步模型调用。 */
export const INLINE_LEASE_MS = 5 * 60_000;

export function inlineLeaseOwner(runId: number): string {
  return `inline:${runId}`;
}

export function inlineLeaseFields(runId: number, now = new Date()) {
  return {
    leaseOwner: inlineLeaseOwner(runId),
    leaseExpiresAt: new Date(now.getTime() + INLINE_LEASE_MS),
  };
}

/** 为 Run 中尚未被其他活跃租约占用的 pending 步骤持有/续租 inline 租约。 */
export async function renewInlineLease(runId: number): Promise<void> {
  const owner = inlineLeaseOwner(runId);
  const now = new Date();
  await db
    .update(runSteps)
    .set({
      leaseOwner: owner,
      leaseExpiresAt: new Date(now.getTime() + INLINE_LEASE_MS),
      updateTime: now,
    })
    .where(
      and(
        eq(runSteps.runId, runId),
        eq(runSteps.status, "pending"),
        or(
          isNull(runSteps.leaseExpiresAt),
          lt(runSteps.leaseExpiresAt, now),
          eq(runSteps.leaseOwner, ""),
          eq(runSteps.leaseOwner, owner),
        ),
      ),
    );
}

/** 释放 inline 租约，让 RunWorker 可接手等待异步完成后的下游步骤。 */
export async function releaseInlineLease(runId: number): Promise<void> {
  const owner = inlineLeaseOwner(runId);
  await db
    .update(runSteps)
    .set({ leaseOwner: "", leaseExpiresAt: null, updateTime: new Date() })
    .where(and(eq(runSteps.runId, runId), eq(runSteps.leaseOwner, owner)));
}
