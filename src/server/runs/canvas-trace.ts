import { and, eq, inArray } from "drizzle-orm";

import { db } from "@/server/db";
import { runSteps, runs } from "@/server/db/schema";

type JsonObject = Record<string, unknown>;

const OPEN_STEP_STATUSES = ["pending", "running", "waiting_async"] as const;

/**
 * 画布执行的 Run/Step 追踪：只记录，不改变节点原有执行与计费。
 * 所有写入失败都只告警，不阻断画布运行。
 */
export class CanvasTrace {
  private runIdValue: number | null = null;
  private order = 0;

  constructor(
    private readonly userId: number,
    private readonly projectId: number,
  ) {}

  get runId(): number | null {
    return this.runIdValue;
  }

  async start(input: { nodeIds?: number[] } = {}): Promise<void> {
    try {
      const now = new Date();
      const [row] = await db
        .insert(runs)
        .values({
          userId: this.userId,
          kind: "canvas",
          status: "running",
          inputs: { project_id: this.projectId, node_ids: input.nodeIds ?? [] },
          manifestSnapshot: { project_id: this.projectId, source: "canvas" },
          startedAt: now,
          updateTime: now,
        })
        .returning();
      this.runIdValue = row?.id ?? null;
    } catch (cause) {
      console.error("[canvas-trace] start failed:", cause);
    }
  }

  async stepStart(
    node: { id: number; type: string; title: string },
    stepKey: string,
    extra: JsonObject = {},
  ): Promise<number | null> {
    if (!this.runIdValue) return null;
    try {
      this.order += 1;
      const now = new Date();
      const [row] = await db
        .insert(runSteps)
        .values({
          runId: this.runIdValue,
          stepKey: stepKey.slice(0, 64),
          orderIndex: this.order,
          stepKind: node.type.slice(0, 16),
          status: "running",
          inputSnapshot: { node_id: node.id, title: node.title, type: node.type, ...extra },
          startedAt: now,
          updateTime: now,
        })
        .onConflictDoNothing()
        .returning();
      return row?.id ?? null;
    } catch (cause) {
      console.error("[canvas-trace] step start failed:", cause);
      return null;
    }
  }

  async stepFinish(
    stepId: number | null,
    patch: {
      status: string;
      output?: unknown;
      prompt?: string;
      error?: string;
      aiTaskId?: number | null;
    },
  ): Promise<void> {
    if (!stepId) return;
    try {
      const now = new Date();
      await db
        .update(runSteps)
        .set({
          status: patch.status.slice(0, 16),
          outputSnapshot: patch.output ?? {},
          ...(patch.prompt !== undefined ? { promptSnapshot: patch.prompt.slice(0, 20_000) } : {}),
          error: (patch.error ?? "").slice(0, 4_000),
          ...(patch.aiTaskId ? { aiTaskId: patch.aiTaskId } : {}),
          finishedAt: patch.status === "waiting_async" ? null : now,
          updateTime: now,
        })
        .where(eq(runSteps.id, stepId));
    } catch (cause) {
      console.error("[canvas-trace] step finish failed:", cause);
    }
  }

  async finish(patch: { status: string; output?: unknown; error?: string }): Promise<void> {
    if (!this.runIdValue) return;
    try {
      const now = new Date();
      await db
        .update(runs)
        .set({
          status: patch.status.slice(0, 16),
          output: patch.output ?? {},
          error: (patch.error ?? "").slice(0, 4_000),
          ...(patch.status === "running" ? {} : { finishedAt: now }),
          updateTime: now,
        })
        .where(eq(runs.id, this.runIdValue));
    } catch (cause) {
      console.error("[canvas-trace] finish failed:", cause);
    }
  }
}

/** 画布轮询发现异步任务到达终态后，回写对应 Step 并在全部结束时收口 Run。 */
export async function completeCanvasStep(input: {
  runId: number;
  stepId: number;
  status: "succeeded" | "failed" | "skipped";
  output?: unknown;
  error?: string;
}): Promise<void> {
  try {
    const now = new Date();
    const [updated] = await db
      .update(runSteps)
      .set({
        status: input.status,
        outputSnapshot: input.output ?? {},
        error: (input.error ?? "").slice(0, 4_000),
        finishedAt: now,
        updateTime: now,
      })
      .where(and(eq(runSteps.id, input.stepId), inArray(runSteps.status, [...OPEN_STEP_STATUSES])))
      .returning();
    if (!updated) return;
    await finalizeCanvasRun(updated.runId);
  } catch (cause) {
    console.error("[canvas-trace] complete step failed:", cause);
  }
}

async function finalizeCanvasRun(runId: number): Promise<void> {
  const rows = await db
    .select({ status: runSteps.status })
    .from(runSteps)
    .where(eq(runSteps.runId, runId));
  const open = rows.some((row) =>
    (OPEN_STEP_STATUSES as readonly string[]).includes(row.status),
  );
  if (open) return;
  const failed = rows.some((row) => row.status === "failed");
  const now = new Date();
  await db
    .update(runs)
    .set({
      status: failed ? "failed" : "succeeded",
      output: { steps: rows.length, failed },
      finishedAt: now,
      updateTime: now,
    })
    .where(eq(runs.id, runId));
}
