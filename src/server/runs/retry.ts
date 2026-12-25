import { and, eq, gt, inArray } from "drizzle-orm";

import { db } from "@/server/db";
import { runSteps, runs } from "@/server/db/schema";
import { PlatformError } from "@/server/platform-error";

import { advanceRun } from "./advance";
import { getRunSummary, type RunSummary } from "./create";

export type RetryStepOptions = {
  confirmRecharge?: boolean;
  continueDownstream?: boolean;
};

/**
 * 重跑单个步骤：
 * - 失败步骤直接重试，下一次执行会重新预扣；
 * - 成功步骤必须确认再次扣费，旧输出进 output_history，下游标 stale；
 * - continueDownstream 仅把 stale 下游恢复为 pending，不重跑当前步骤。
 */
export async function retryRunStep(
  userId: number,
  runId: number,
  stepKey: string,
  options: RetryStepOptions = {},
): Promise<RunSummary> {
  const key = stepKey.trim();
  if (!key) throw new PlatformError("INVALID_INPUT", "缺少步骤标识");

  await db.transaction(async (tx) => {
    const [run] = await tx
      .select()
      .from(runs)
      .where(and(eq(runs.id, runId), eq(runs.userId, userId)))
      .for("update")
      .limit(1);
    if (!run) throw new PlatformError("RUN_NOT_FOUND", "运行不存在", 404);

    const now = new Date();

    if (options.continueDownstream) {
      const resumed = await tx
        .update(runSteps)
        .set({ status: "pending", nextRunAt: null, updateTime: now })
        .where(and(eq(runSteps.runId, runId), eq(runSteps.status, "stale")))
        .returning();
      if (!resumed.length) return;
      await tx
        .update(runs)
        .set({ status: "running", error: "", finishedAt: null, updateTime: now })
        .where(eq(runs.id, runId));
      return;
    }

    if (run.status === "canceled") {
      throw new PlatformError("RUN_BUSY", "已取消的运行不能重试", 409);
    }

    const [step] = await tx
      .select()
      .from(runSteps)
      .where(and(eq(runSteps.runId, runId), eq(runSteps.stepKey, key)))
      .for("update")
      .limit(1);
    if (!step) throw new PlatformError("STEP_NOT_FOUND", "运行步骤不存在", 404);
    if (step.status === "running" || step.status === "waiting_async") {
      throw new PlatformError("RUN_BUSY", "步骤正在执行，不能重试", 409);
    }

    if (step.status === "succeeded") {
      if (!options.confirmRecharge) {
        throw new PlatformError(
          "RECHARGE_CONFIRM_REQUIRED",
          "重跑已完成步骤需要确认再次扣费",
          409,
        );
      }
      const history = Array.isArray(step.outputHistory)
        ? [...step.outputHistory, step.outputSnapshot]
        : [step.outputSnapshot];
      await tx
        .update(runSteps)
        .set({ outputHistory: history, updateTime: now })
        .where(eq(runSteps.id, step.id));
      await tx
        .update(runSteps)
        .set({ status: "stale", updateTime: now })
        .where(
          and(
            eq(runSteps.runId, runId),
            gt(runSteps.orderIndex, step.orderIndex),
            inArray(runSteps.status, ["succeeded", "skipped", "pending"]),
          ),
        );
    }

    await tx
      .update(runSteps)
      .set({
        status: "pending",
        attempt: step.attempt + 1,
        chargedPoints: 0,
        refundedPoints: 0,
        outputSnapshot: {},
        promptSnapshot: "",
        error: "",
        errorKind: "",
        nextRunAt: now,
        startedAt: null,
        finishedAt: null,
        leaseOwner: "",
        leaseExpiresAt: null,
        updateTime: now,
      })
      .where(eq(runSteps.id, step.id));

    await tx
      .update(runs)
      .set({
        status: "running",
        error: "",
        finishedAt: null,
        updateTime: now,
      })
      .where(eq(runs.id, run.id));
  });

  await advanceRun(runId);
  return getRunSummary(userId, runId);
}
