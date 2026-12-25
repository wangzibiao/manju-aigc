import { and, desc, eq, inArray, sql } from "drizzle-orm";

import { db } from "@/server/db";
import { aiTasks, reverseTasks, runSteps, runs } from "@/server/db/schema";

/** 旧记录中心的两张兼容表。 */
export type LegacyRecordKind = "reverse_task" | "generation";

const OPEN_STEP_STATUSES = ["pending", "running", "waiting_async"] as const;
const ACTIVE_RUN_STATUSES = ["queued", "running"] as const;

export type LegacyRunHandle = {
  runId: number;
  stepId: number;
  /** 由本模块创建的 Run 才负责收口；场景 Run 由场景链路自己推进。 */
  owned: true;
};

export type LegacyRunLink = {
  runId: number;
  stepId: number | null;
  owned: boolean;
};

export type LegacyRunSummary = {
  id: number;
  kind: string;
  recipeKey: string;
  status: string;
  output: Record<string, unknown>;
  error: string;
  startedAt: string | null;
  finishedAt: string | null;
  createTime: string;
};

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function summaryOf(row: typeof runs.$inferSelect): LegacyRunSummary {
  return {
    id: row.id,
    kind: row.kind,
    recipeKey: row.recipeKey,
    status: row.status,
    output: asObject(row.output),
    error: row.error,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
    createTime: row.createTime.toISOString(),
  };
}

/**
 * 为一条旧表任务补建 Run + 单条 Step。
 * 兼容层只做旁路记录，任何失败都只告警，不影响旧链路落库与返回。
 */
export async function beginLegacyRun(input: {
  userId: number;
  legacyKind: LegacyRecordKind;
  recipeKey: string;
  inputs: Record<string, unknown>;
  stepKey: string;
  stepKind: string;
  stepStatus: "running" | "waiting_async";
  estimatedPoints?: number;
  productId?: number;
}): Promise<LegacyRunHandle | null> {
  try {
    const now = new Date();
    const points = Math.max(0, Math.round(input.estimatedPoints ?? 0));
    return await db.transaction(async (tx) => {
      const [run] = await tx
        .insert(runs)
        .values({
          userId: input.userId,
          kind: "tool",
          recipeKey: input.recipeKey.trim().slice(0, 64),
          recipeVersion: "legacy-v1",
          status: "running",
          estimatePoints: points,
          productId: input.productId ?? null,
          inputs: input.inputs,
          manifestSnapshot: { source: "legacy_compat", legacy_kind: input.legacyKind },
          startedAt: now,
          updateTime: now,
        })
        .returning();
      if (!run) throw new Error("创建兼容运行失败");

      const prompt = typeof input.inputs.prompt === "string" ? input.inputs.prompt : "";
      const [step] = await tx
        .insert(runSteps)
        .values({
          runId: run.id,
          stepKey: input.stepKey.trim().slice(0, 64) || "legacy",
          orderIndex: 1,
          stepKind: input.stepKind.trim().slice(0, 16) || "legacy",
          status: input.stepStatus,
          inputSnapshot: input.inputs,
          promptSnapshot: prompt.slice(0, 20_000),
          estimatedPoints: points,
          startedAt: now,
          updateTime: now,
        })
        .returning();
      if (!step) throw new Error("创建兼容运行步骤失败");
      return { runId: run.id, stepId: step.id, owned: true as const };
    });
  } catch (cause) {
    console.error("[legacy-run] begin failed:", cause);
    return null;
  }
}

/** 异步任务入队后把 ai_task 绑定到兼容 Step，供 onAiTaskFinished 回写。 */
export async function attachLegacyStep(
  handle: LegacyRunHandle,
  aiTaskId: number,
): Promise<void> {
  try {
    await db
      .update(runSteps)
      .set({ aiTaskId, updateTime: new Date() })
      .where(and(eq(runSteps.id, handle.stepId), eq(runSteps.runId, handle.runId)));
  } catch (cause) {
    console.error("[legacy-run] attach step failed:", cause);
  }
}

/** 在 Run 的 manifestSnapshot.legacy 上记录旧记录 ID，供按 ID 反查。 */
export async function linkLegacyRecord(input: {
  userId: number;
  runId: number;
  legacyKind: LegacyRecordKind;
  legacyId: number;
}): Promise<void> {
  try {
    const link = JSON.stringify({ kind: input.legacyKind, id: input.legacyId });
    await db
      .update(runs)
      .set({
        manifestSnapshot: sql`jsonb_set(coalesce(${runs.manifestSnapshot}, '{}'::jsonb), '{legacy}', ${link}::jsonb, true)`,
        updateTime: new Date(),
      })
      .where(and(eq(runs.id, input.runId), eq(runs.userId, input.userId)));
  } catch (cause) {
    console.error("[legacy-run] link record failed:", cause);
  }
}

/** 收口本模块创建的 Run/Step；已终态的步骤与 Run 不覆盖（异步任务可能已先完成）。 */
export async function completeLegacyRun(input: {
  userId: number;
  runId: number;
  stepId: number;
  status: "succeeded" | "failed" | "canceled";
  output?: Record<string, unknown>;
  error?: string;
}): Promise<void> {
  try {
    const now = new Date();
    const output = input.output ?? {};
    const error = (input.error ?? "").slice(0, 4_000);
    await db
      .update(runSteps)
      .set({
        status: input.status,
        outputSnapshot: output,
        error,
        finishedAt: now,
        updateTime: now,
      })
      .where(
        and(
          eq(runSteps.id, input.stepId),
          eq(runSteps.runId, input.runId),
          inArray(runSteps.status, [...OPEN_STEP_STATUSES]),
        ),
      );
    await db
      .update(runs)
      .set({
        status: input.status,
        output,
        error,
        finishedAt: now,
        updateTime: now,
      })
      .where(
        and(
          eq(runs.id, input.runId),
          eq(runs.userId, input.userId),
          inArray(runs.status, [...ACTIVE_RUN_STATUSES]),
        ),
      );
  } catch (cause) {
    console.error("[legacy-run] complete failed:", cause);
  }
}

async function findRun(userId: number, runId: number): Promise<LegacyRunSummary | null> {
  const [row] = await db
    .select()
    .from(runs)
    .where(and(eq(runs.id, runId), eq(runs.userId, userId)))
    .limit(1);
  return row ? summaryOf(row) : null;
}

/**
 * 按旧记录 ID 反查对应 Run：
 * - generation：先读 ai_tasks.run_id，再回退 run_steps.ai_task_id（画布历史任务）；
 * - reverse_task：读 Run manifestSnapshot.legacy 映射。
 * 用户只能反查自己的记录。
 */
export async function findLegacyRun(
  userId: number,
  legacyKind: LegacyRecordKind,
  legacyId: number,
): Promise<LegacyRunSummary | null> {
  if (!Number.isInteger(legacyId) || legacyId <= 0) return null;

  if (legacyKind === "generation") {
    const [task] = await db
      .select({ runId: aiTasks.runId })
      .from(aiTasks)
      .where(and(eq(aiTasks.id, legacyId), eq(aiTasks.userId, userId)))
      .limit(1);
    if (!task) return null;
    if (task.runId) return findRun(userId, task.runId);
    const [step] = await db
      .select({ runId: runSteps.runId })
      .from(runSteps)
      .where(eq(runSteps.aiTaskId, legacyId))
      .limit(1);
    if (step) return findRun(userId, step.runId);
  } else {
    const [task] = await db
      .select({ id: reverseTasks.id })
      .from(reverseTasks)
      .where(and(eq(reverseTasks.id, legacyId), eq(reverseTasks.userId, userId)))
      .limit(1);
    if (!task) return null;
  }

  const [run] = await db
    .select()
    .from(runs)
    .where(
      and(
        eq(runs.userId, userId),
        sql`${runs.manifestSnapshot}->'legacy'->>'kind' = ${legacyKind}`,
        sql`${runs.manifestSnapshot}->'legacy'->>'id' = ${String(legacyId)}`,
      ),
    )
    .orderBy(desc(runs.id))
    .limit(1);
  return run ? summaryOf(run) : null;
}

/** 可重入回填：把画布历史任务的 ai_tasks.run_id 用 run_steps.ai_task_id 补齐。 */
export async function backfillLegacyRunLinks(input: {
  dryRun: boolean;
  limit?: number;
}): Promise<{ scanned: number; linked: number; skipped: number }> {
  const limit = Math.min(Math.max(1, Math.floor(input.limit ?? 200)), 2_000);
  const tasks = await db
    .select({ id: aiTasks.id, runId: aiTasks.runId })
    .from(aiTasks)
    .orderBy(aiTasks.id)
    .limit(limit);

  let linked = 0;
  let skipped = 0;
  for (const task of tasks) {
    if (task.runId) {
      skipped += 1;
      continue;
    }
    const [step] = await db
      .select({ runId: runSteps.runId })
      .from(runSteps)
      .where(eq(runSteps.aiTaskId, task.id))
      .limit(1);
    if (!step) {
      skipped += 1;
      continue;
    }
    if (!input.dryRun) {
      await db.update(aiTasks).set({ runId: step.runId, updateTime: new Date() }).where(eq(aiTasks.id, task.id));
    }
    linked += 1;
  }
  return { scanned: tasks.length, linked, skipped };
}
