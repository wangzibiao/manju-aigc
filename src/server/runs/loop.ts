import { and, eq } from "drizzle-orm";

import { db } from "@/server/db";
import { runSteps } from "@/server/db/schema";
import type { ScenarioDagStep } from "@/server/scenarios/dag";
import { conditionMatched } from "@/server/scenarios/dag";

import type { RunRow, RunStepRow } from "./create";

/**
 * 步骤成功后评估 loop：未结束且未达上限时把同一步骤重挂为 pending，
 * attempt +1 作为下一次执行的计费/异步幂等键；返回 true 表示已重挂。
 */
export async function maybeContinueLoop(
  run: RunRow,
  step: RunStepRow,
  dagStep: ScenarioDagStep | undefined,
  output: unknown,
): Promise<boolean> {
  const loop = dagStep?.loop;
  if (!loop || step.attempt >= loop.max) return false;

  const rows = await db
    .select({
      stepKey: runSteps.stepKey,
      status: runSteps.status,
      outputSnapshot: runSteps.outputSnapshot,
    })
    .from(runSteps)
    .where(eq(runSteps.runId, run.id));

  const stepsContext: Record<string, unknown> = {};
  for (const row of rows) {
    if (row.stepKey === step.stepKey) {
      stepsContext[row.stepKey] = output;
    } else if (row.status === "succeeded" || row.status === "skipped") {
      stepsContext[row.stepKey] = row.outputSnapshot;
    }
  }
  if (loop.until && conditionMatched(loop.until, { steps: stepsContext })) return false;

  const history = Array.isArray(step.outputHistory)
    ? [...step.outputHistory, output]
    : [step.outputHistory];
  const now = new Date();
  const [updated] = await db
    .update(runSteps)
    .set({
      status: "pending",
      attempt: step.attempt + 1,
      outputHistory: history,
      chargedPoints: 0,
      refundedPoints: 0,
      error: "",
      errorKind: "",
      startedAt: null,
      finishedAt: null,
      nextRunAt: now,
      updateTime: now,
    })
    .where(and(eq(runSteps.id, step.id), eq(runSteps.status, "succeeded")))
    .returning();
  return Boolean(updated);
}
