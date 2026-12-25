import { randomUUID } from "node:crypto";
import { hostname } from "node:os";

import { and, asc, eq, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";

import { db } from "@/server/db";
import { runSteps, runs, skillVersions } from "@/server/db/schema";
import { dependencyReady, parseDagManifest } from "@/server/scenarios/dag";
import { validateJsonSchema } from "@/server/skills/validate";
import type { AiTaskRow } from "@/server/tasks";

import { advanceRun } from "./advance";
import { refundStep } from "./billing";
import type { RunStepRow } from "./create";
import {
  executeAtomicStep,
  type AsyncEnqueue,
  type AtomicCallModel,
} from "./execute";
import { maybeContinueLoop } from "./loop";

export type ResumeProcessOptions = {
  callModel?: AtomicCallModel;
  enqueueAsync?: AsyncEnqueue;
};

const ACTIVE_RUN_STATUSES = ["queued", "running"];
const LEASE_MS = 60_000;
const BLOCKED_RETRY_MS = 5_000;

function taskOutputOf(task: AiTaskRow): Record<string, unknown> {
  return {
    assets: Array.isArray(task.assets) ? task.assets : [],
    message: task.message,
  };
}

async function markStepFailed(
  step: RunStepRow,
  task: AiTaskRow,
  message: string,
): Promise<void> {
  const now = new Date();
  await db
    .update(runSteps)
    .set({
      status: "failed",
      errorKind: task.errorKind || "EXECUTION_FAILED",
      error: message.slice(0, 4_000),
      refundedPoints: task.pointsRefunded,
      leaseOwner: "",
      leaseExpiresAt: null,
      finishedAt: now,
      updateTime: now,
    })
    .where(and(eq(runSteps.id, step.id), eq(runSteps.status, "waiting_async")));
}

/**
 * ai_tasks 进入终态后回写对应 run_steps，并推进下游。
 * 由 tasks/index.ts 的 finishTask 在事务提交后调用。
 */
export async function onAiTaskFinished(task: AiTaskRow): Promise<void> {
  const [step] = await db
    .select()
    .from(runSteps)
    .where(
      and(eq(runSteps.aiTaskId, task.id), eq(runSteps.status, "waiting_async")),
    )
    .limit(1);
  if (!step) return;

  const [run] = await db.select().from(runs).where(eq(runs.id, step.runId)).limit(1);
  if (!run) return;

  if (task.state === "succeeded") {
    const output = taskOutputOf(task);
    let outputError = "";
    if (step.skillVersionId) {
      const [version] = await db
        .select()
        .from(skillVersions)
        .where(eq(skillVersions.id, step.skillVersionId))
        .limit(1);
      if (version) {
        try {
          validateJsonSchema(version.outputSchema, output, "output");
        } catch (error) {
          outputError = error instanceof Error ? error.message : "异步任务输出不符合 Schema";
        }
      }
    }

    if (outputError) {
      await refundStep(run.userId, run.id, step.id);
      await markStepFailed(step, task, outputError);
      await advanceRun(run.id);
      return;
    }

    const now = new Date();
    const [updated] = await db
      .update(runSteps)
      .set({
        status: "succeeded",
        outputSnapshot: output,
        // Run 步骤在入队前已由 chargeStep 预扣，任务侧 pointsCharged 通常为 0，不能被覆盖。
        chargedPoints: step.chargedPoints > 0 ? step.chargedPoints : task.pointsCharged,
        refundedPoints: task.pointsRefunded,
        leaseOwner: "",
        leaseExpiresAt: null,
        finishedAt: now,
        updateTime: now,
      })
      .where(and(eq(runSteps.id, step.id), eq(runSteps.status, "waiting_async")))
      .returning();
    if (!updated) return;
    try {
      const graph = parseDagManifest(run.manifestSnapshot);
      await maybeContinueLoop(run, updated, graph.get(step.stepKey), output);
    } catch (loopError) {
      console.error(`[run-worker] loop continuation ${step.id} failed:`, loopError);
    }
    await advanceRun(run.id);
    return;
  }

  await refundStep(run.userId, run.id, step.id);
  await markStepFailed(step, task, task.error || task.message || "异步任务失败");
  await advanceRun(run.id);
}

function ordered(steps: RunStepRow[]): RunStepRow[] {
  return [...steps].sort((a, b) => a.orderIndex - b.orderIndex || a.id - b.id);
}

async function releaseLease(stepId: number, workerId: string, nextRunAt?: Date): Promise<void> {
  await db
    .update(runSteps)
    .set({
      leaseOwner: "",
      leaseExpiresAt: null,
      ...(nextRunAt ? { nextRunAt } : {}),
      updateTime: new Date(),
    })
    .where(and(eq(runSteps.id, stepId), eq(runSteps.leaseOwner, workerId)));
}

/** Worker 领取到期且所属 Run 仍在运行的 pending 步骤。 */
export async function claimDueRunSteps(
  workerId: string,
  limit = 20,
  options: { runIds?: number[] } = {},
): Promise<RunStepRow[]> {
  const runIds = (options.runIds ?? []).filter((id) => Number.isFinite(id));
  return db.transaction(async (tx) => {
    const due = await tx
      .select({ step: runSteps })
      .from(runSteps)
      .innerJoin(runs, eq(runSteps.runId, runs.id))
      .where(
        and(
          eq(runSteps.status, "pending"),
          lte(runSteps.nextRunAt, new Date()),
          or(
            isNull(runSteps.leaseExpiresAt),
            lt(runSteps.leaseExpiresAt, new Date()),
            eq(runSteps.leaseOwner, workerId),
          ),
          inArray(runs.status, ACTIVE_RUN_STATUSES),
          ...(runIds.length ? [inArray(runSteps.runId, runIds)] : []),
        ),
      )
      .orderBy(sql`${runSteps.nextRunAt} asc nulls first`, runSteps.id)
      .limit(limit)
      .for("update", { skipLocked: true });
    const rows = due.map((item) => item.step);
    if (!rows.length) return [];
    return tx
      .update(runSteps)
      .set({
        leaseOwner: workerId,
        leaseExpiresAt: new Date(Date.now() + LEASE_MS),
        updateTime: new Date(),
      })
      .where(inArray(runSteps.id, rows.map((row) => row.id)))
      .returning();
  });
}

async function processClaimedStep(
  workerId: string,
  row: RunStepRow,
  options: ResumeProcessOptions,
): Promise<void> {
  const [run] = await db.select().from(runs).where(eq(runs.id, row.runId)).limit(1);
  if (!run || !ACTIVE_RUN_STATUSES.includes(run.status)) {
    await releaseLease(row.id, workerId);
    return;
  }

  const steps = ordered(
    await db
      .select()
      .from(runSteps)
      .where(eq(runSteps.runId, row.runId))
      .orderBy(asc(runSteps.orderIndex), asc(runSteps.id)),
  );
  const graph = parseDagManifest(run.manifestSnapshot);
  const statusByKey = new Map(steps.map((step) => [step.stepKey, step.status]));
  const target = steps.find((step) => step.id === row.id);
  if (!target || !dependencyReady(graph, (key) => statusByKey.get(key), target.stepKey)) {
    await releaseLease(row.id, workerId, new Date(Date.now() + BLOCKED_RETRY_MS));
    return;
  }

  try {
    await executeAtomicStep(run.userId, run.id, {
      stepKey: row.stepKey,
      callModel: options.callModel,
      enqueueAsync: options.enqueueAsync,
    });
  } catch (cause) {
    console.error(`[run-worker] run ${run.id} step ${row.stepKey} failed:`, cause);
  } finally {
    await releaseLease(row.id, workerId);
  }
}

export async function processDueRunStep(
  workerId: string,
  row: RunStepRow,
  options: ResumeProcessOptions = {},
): Promise<void> {
  await processClaimedStep(workerId, row, options);
}

const IDLE_MS = 2_000;
const BATCH_SIZE = 20;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function loop(workerId: string): Promise<void> {
  for (;;) {
    try {
      const steps = await claimDueRunSteps(workerId, BATCH_SIZE);
      if (!steps.length) {
        await sleep(IDLE_MS);
        continue;
      }
      await Promise.all(
        steps.map((step) =>
          processClaimedStep(workerId, step, {}).catch((cause) => {
            console.error(`[run-worker] step ${step.id} failed:`, cause);
          }),
        ),
      );
    } catch (cause) {
      console.error("[run-worker] loop error:", cause);
      await sleep(IDLE_MS);
    }
  }
}

const globalForRunWorker = globalThis as unknown as { __runWorkerStarted?: boolean };

/** 每个服务进程只启动一次；多实例之间靠 run_steps 租约互斥。 */
export function startRunWorker(): void {
  if (globalForRunWorker.__runWorkerStarted) return;
  globalForRunWorker.__runWorkerStarted = true;
  const workerId = `run-${hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`;
  void loop(workerId);
}

export type { RunStepRow };
