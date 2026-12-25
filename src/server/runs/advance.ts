import { and, asc, eq, inArray } from "drizzle-orm";

import { db } from "@/server/db";
import { runSteps, runs } from "@/server/db/schema";

import { dependencyReady, parseDagManifest } from "../scenarios/dag";

const ACTIVE_RUN_STATUSES = ["queued", "running"];
const TERMINAL_RUN_STATUSES = ["succeeded", "failed", "canceled"];

type RunStepRow = typeof runSteps.$inferSelect;

function ordered(steps: RunStepRow[]): RunStepRow[] {
  return [...steps].sort((a, b) => a.orderIndex - b.orderIndex || a.id - b.id);
}

function done(step: RunStepRow): boolean {
  return step.status === "succeeded" || step.status === "skipped";
}

/**
 * 步骤状态变化后统一收口：
 * - 有失败步骤 → Run failed；
 * - 有运行中/等待异步步骤 → 保持 running；
 * - 全部完成 → Run succeeded；
 * - 否则按场景 DAG 依赖把可执行 pending 步骤全部置为到期。
 * 依赖被条件跳过的下游步骤会级联标记为 skipped。
 */
export async function advanceRun(runId: number): Promise<void> {
  const [run] = await db.select().from(runs).where(eq(runs.id, runId)).limit(1);
  if (!run || TERMINAL_RUN_STATUSES.includes(run.status)) return;

  const steps = await db
    .select()
    .from(runSteps)
    .where(eq(runSteps.runId, runId))
    .orderBy(asc(runSteps.orderIndex), asc(runSteps.id));
  if (!steps.length) return;

  const now = new Date();
  const failed = steps.find((step) => step.status === "failed");
  if (failed) {
    await db
      .update(runs)
      .set({
        status: "failed",
        error: failed.error || "运行步骤失败",
        finishedAt: now,
        updateTime: now,
      })
      .where(and(eq(runs.id, runId), inArray(runs.status, ACTIVE_RUN_STATUSES)));
    return;
  }

  if (steps.some((step) => step.status === "running" || step.status === "waiting_async")) {
    return;
  }

  const graph = parseDagManifest(run.manifestSnapshot);
  const statusByKey = new Map(steps.map((step) => [step.stepKey, step.status]));

  let changed = true;
  while (changed) {
    changed = false;
    for (const step of steps) {
      if (statusByKey.get(step.stepKey) !== "pending") continue;
      const deps = graph.get(step.stepKey)?.dependsOn ?? [];
      if (!deps.some((dep) => statusByKey.get(dep) === "skipped")) continue;
      const [updated] = await db
        .update(runSteps)
        .set({
          status: "skipped",
          errorKind: "",
          error: "",
          finishedAt: now,
          updateTime: now,
        })
        .where(and(eq(runSteps.id, step.id), eq(runSteps.status, "pending")))
        .returning();
      if (updated) {
        statusByKey.set(step.stepKey, "skipped");
        changed = true;
      }
    }
  }

  if (steps.every((step) => done({ ...step, status: statusByKey.get(step.stepKey) ?? step.status }))) {
    const last = [...ordered(steps)]
      .reverse()
      .find((step) => statusByKey.get(step.stepKey) === "succeeded");
    await db
      .update(runs)
      .set({
        status: "succeeded",
        output: last?.outputSnapshot ?? {},
        finishedAt: now,
        updateTime: now,
      })
      .where(and(eq(runs.id, runId), inArray(runs.status, ACTIVE_RUN_STATUSES)));
    return;
  }

  for (const step of ordered(steps)) {
    if (statusByKey.get(step.stepKey) !== "pending") continue;
    if (!dependencyReady(graph, (key) => statusByKey.get(key), step.stepKey)) continue;
    if (!step.nextRunAt || step.nextRunAt.getTime() > now.getTime()) {
      await db
        .update(runSteps)
        .set({ nextRunAt: now, updateTime: now })
        .where(and(eq(runSteps.id, step.id), eq(runSteps.status, "pending")));
    }
  }
}
