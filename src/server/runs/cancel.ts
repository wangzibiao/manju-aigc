import { and, eq, inArray } from "drizzle-orm";

import { db } from "@/server/db";
import { runSteps, runs } from "@/server/db/schema";
import { PlatformError } from "@/server/platform-error";
import { cancelTask } from "@/server/tasks";

import { refundStep } from "./billing";
import { getRunSummary, type RunSummary } from "./create";

const ACTIVE_STEP_STATUSES = ["pending", "waiting_async"];

/**
 * 取消运行：未执行步骤直接取消，等待中的异步任务取消并退点。
 * 有 running 步骤时拒绝，避免模型调用与结果回写互相覆盖。
 */
export async function cancelRun(userId: number, runId: number): Promise<RunSummary> {
  const canceledTasks: Array<{ stepId: number; taskId: number }> = [];

  await db.transaction(async (tx) => {
    const [run] = await tx
      .select()
      .from(runs)
      .where(and(eq(runs.id, runId), eq(runs.userId, userId)))
      .for("update")
      .limit(1);
    if (!run) throw new PlatformError("RUN_NOT_FOUND", "运行不存在", 404);
    if (run.status === "canceled" || run.status === "succeeded" || run.status === "failed") {
      return;
    }

    const steps = await tx
      .select()
      .from(runSteps)
      .where(eq(runSteps.runId, runId))
      .for("update");
    if (steps.some((step) => step.status === "running")) {
      throw new PlatformError("RUN_BUSY", "步骤正在执行，暂时不能取消", 409);
    }

    const now = new Date();
    for (const step of steps) {
      if (!ACTIVE_STEP_STATUSES.includes(step.status)) continue;
      if (step.status === "waiting_async" && step.aiTaskId) {
        canceledTasks.push({ stepId: step.id, taskId: step.aiTaskId });
      }
      await tx
        .update(runSteps)
        .set({
          status: "canceled",
          leaseOwner: "",
          leaseExpiresAt: null,
          finishedAt: now,
          updateTime: now,
        })
        .where(and(eq(runSteps.id, step.id), inArray(runSteps.status, ACTIVE_STEP_STATUSES)));
    }

    await tx
      .update(runs)
      .set({
        status: "canceled",
        error: "",
        canceledAt: now,
        finishedAt: now,
        updateTime: now,
      })
      .where(eq(runs.id, runId));
  });

  for (const item of canceledTasks) {
    try {
      await refundStep(userId, runId, item.stepId);
    } catch (error) {
      console.error(`[runs] refund canceled step ${item.stepId} failed:`, error);
    }
    try {
      await cancelTask(item.taskId, userId);
    } catch (error) {
      console.error(`[runs] cancel ai task ${item.taskId} failed:`, error);
    }
  }

  return getRunSummary(userId, runId);
}
