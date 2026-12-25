import { eq } from "drizzle-orm";

import { db } from "@/server/db";
import { runs } from "@/server/db/schema";
import { dependencyReady, parseDagManifest } from "@/server/scenarios/dag";

import { getRunSummary, type RunSummary } from "./create";
import {
  executeAtomicStep,
  type AsyncEnqueue,
  type AtomicCallModel,
} from "./execute";
import { releaseInlineLease, renewInlineLease } from "./lease";

export type DriveRunOptions = {
  callModel?: AtomicCallModel;
  enqueueAsync?: AsyncEnqueue;
  maxSteps?: number;
};

/**
 * 同步驱动一个 Run：按场景 DAG 依赖执行所有已就绪的 pending 步骤，
 * 异步步骤挂起后继续执行其他就绪分支；遇到失败、stale 或终态即返回当前摘要。
 */
export async function driveRun(
  userId: number,
  runId: number,
  options: DriveRunOptions = {},
): Promise<RunSummary> {
  const limit = Math.max(1, Math.min(Math.round(options.maxSteps ?? 20), 50));
  await renewInlineLease(runId);
  try {
    let summary = await getRunSummary(userId, runId);
    const [run] = await db.select().from(runs).where(eq(runs.id, runId)).limit(1);
    if (!run) return summary;
    const graph = parseDagManifest(run.manifestSnapshot);

    for (let index = 0; index < limit; index += 1) {
      if (summary.status !== "queued" && summary.status !== "running") return summary;
      const statusOf = (stepKey: string) =>
        summary.steps.find((step) => step.stepKey === stepKey)?.status;
      const next = summary.steps.find(
        (step) => step.status === "pending" && dependencyReady(graph, statusOf, step.stepKey),
      );
      if (!next) return summary;

      await renewInlineLease(runId);
      summary = await executeAtomicStep(userId, runId, {
        stepKey: next.stepKey,
        callModel: options.callModel,
        enqueueAsync: options.enqueueAsync,
      });
      const after = summary.steps.find((step) => step.stepKey === next.stepKey);
      // 循环步骤成功后会重挂为 pending，继续驱动下一轮。
      if (!after || after.status === "failed" || after.status === "stale") return summary;
    }

    return summary;
  } finally {
    await releaseInlineLease(runId).catch((cause) => {
      console.error(`[runs] release inline lease ${runId} failed:`, cause);
    });
  }
}
