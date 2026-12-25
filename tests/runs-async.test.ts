import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { aiTasks, runSteps, runs } from "@/server/db/schema";
import { createSkillRun, getRunSummary } from "@/server/runs/create";
import { executeAtomicStep } from "@/server/runs/execute";
import { inlineLeaseOwner, renewInlineLease } from "@/server/runs/lease";
import {
  claimDueRunSteps,
  onAiTaskFinished,
  processDueRunStep,
} from "@/server/runs/resume";
import {
  createSkill,
  publishSkillVersion,
  type SkillVersionContent,
} from "@/server/skills/versioning";

import { TestContext } from "./helpers";

const ctx = new TestContext();
const adminId = "zz_test_admin";
let skillSeq = 0;

afterAll(async () => {
  await ctx.cleanup();
});

async function publishedSkill(content: SkillVersionContent) {
  const created = await createSkill({
    slug: ctx.name(`async_skill_${skillSeq++}`),
    name: "异步运行测试 Skill",
    createdBy: adminId,
    content,
  });
  ctx.trackSkillId(created.skill.id);
  await publishSkillVersion(created.skill.id, 1, adminId);
  return created;
}

async function insertTask(userId: number, runId: number, prompt: string) {
  const [task] = await db
    .insert(aiTasks)
    .values({
      userId,
      type: "image",
      provider: "local",
      state: "running",
      progress: 10,
      prompt,
      options: {},
      source: "run",
      sourceId: String(runId),
      runId,
    })
    .returning();
  if (!task) throw new Error("创建测试任务失败");
  return task;
}

async function finishTaskRow(
  taskId: number,
  patch: Partial<typeof aiTasks.$inferInsert>,
) {
  await db
    .update(aiTasks)
    .set({ nextPollAt: null, finishedAt: new Date(), progress: 100, ...patch })
    .where(eq(aiTasks.id, taskId));
  const [row] = await db.select().from(aiTasks).where(eq(aiTasks.id, taskId)).limit(1);
  if (!row) throw new Error("读取测试任务失败");
  return row;
}

describe("异步恢复与 RunWorker", () => {
  it("异步能力挂起步骤，任务成功后恢复并收尾 Run", async () => {
    const user = await ctx.createUser("async_ok");
    await ctx.fundUser(user.id, 8);
    const skill = await publishedSkill({
      executorType: "atomic",
      inputSchema: {
        type: "object",
        properties: { topic: { type: "string" } },
      },
      outputSchema: {
        type: "object",
        required: ["assets"],
        properties: { assets: { type: "array" } },
      },
      userPromptTemplate: "画一张{{topic}}主图",
      capabilityBindings: {
        image: { capability: "image.generate", options: { aspect_ratio: "1:1" } },
      },
    });

    const created = await createSkillRun({
      userId: user.id,
      skillSlug: skill.skill.slug,
      inputs: { topic: "挂耳咖啡" },
      idempotencyKey: `async-${ctx.suffix}-ok`,
    });
    ctx.trackRunId(created.run.id);

    let seenPrompt = "";
    let taskId = 0;
    const waiting = await executeAtomicStep(user.id, created.run.id, {
      enqueueAsync: async (input) => {
        seenPrompt = input.prompt;
        const task = await insertTask(input.userId, input.runId, input.prompt);
        taskId = task.id;
        return { id: task.id };
      },
    });

    expect(seenPrompt).toContain("挂耳咖啡");
    expect(waiting.status).toBe("running");
    expect(waiting.steps[0]?.status).toBe("waiting_async");

    const done = await finishTaskRow(taskId, {
      state: "succeeded",
      assets: [{ url: "https://cdn.test/a.png", mime: "image/png" }],
      message: "生成完成",
      pointsCharged: 5,
    });
    await onAiTaskFinished(done);

    const summary = await getRunSummary(user.id, created.run.id);
    expect(summary.status).toBe("succeeded");
    expect(summary.steps[0]?.status).toBe("succeeded");
    expect(summary.steps[0]?.chargedPoints).toBe(8);
    expect(summary.output).toMatchObject({
      assets: [{ url: "https://cdn.test/a.png" }],
    });
  }, 60_000);

  it("异步任务失败时步骤与 Run 一起失败，并记录退款", async () => {
    const user = await ctx.createUser("async_fail");
    await ctx.fundUser(user.id, 8);
    const skill = await publishedSkill({
      executorType: "atomic",
      userPromptTemplate: "生成失败测试",
      capabilityBindings: { image: { capability: "image.generate" } },
    });

    const created = await createSkillRun({
      userId: user.id,
      skillSlug: skill.skill.slug,
      inputs: {},
      idempotencyKey: `async-${ctx.suffix}-fail`,
    });
    ctx.trackRunId(created.run.id);

    let taskId = 0;
    await executeAtomicStep(user.id, created.run.id, {
      enqueueAsync: async (input) => {
        const task = await insertTask(input.userId, input.runId, input.prompt);
        taskId = task.id;
        return { id: task.id };
      },
    });

    const failed = await finishTaskRow(taskId, {
      state: "failed",
      error: "上游生成失败",
      errorKind: "upstream",
      message: "上游生成失败",
      pointsCharged: 8,
      pointsRefunded: 8,
    });
    await onAiTaskFinished(failed);

    const summary = await getRunSummary(user.id, created.run.id);
    expect(summary.status).toBe("failed");
    expect(summary.error).toContain("上游生成失败");
    expect(summary.steps[0]?.status).toBe("failed");
    expect(summary.steps[0]?.refundedPoints).toBe(8);
  }, 60_000);

  it("Worker 领取到期步骤，仅当前置步骤完成后执行下游", async () => {
    const user = await ctx.createUser("async_worker");
    const upstream = await publishedSkill({
      executorType: "atomic",
      outputSchema: {
        type: "object",
        required: ["assets"],
        properties: { assets: { type: "array" } },
      },
      userPromptTemplate: "生成上游图片",
      capabilityBindings: { image: { capability: "image.generate" } },
    });
    const downstream = await publishedSkill({
      executorType: "atomic",
      outputSchema: {
        type: "object",
        required: ["text"],
        properties: { text: { type: "string" } },
      },
      userPromptTemplate: "请继续生成下游内容",
    });

    const [run] = await db
      .insert(runs)
      .values({
        userId: user.id,
        kind: "skill",
        status: "running",
        manifestSnapshot: { schemaVersion: 1, dictionaries: {} },
        inputs: {},
      })
      .returning();
    if (!run) throw new Error("创建测试 Run 失败");
    ctx.trackRunId(run.id);

    const [first] = await db
      .insert(runSteps)
      .values({
        runId: run.id,
        stepKey: "first",
        orderIndex: 0,
        skillVersionId: upstream.version.id,
        status: "waiting_async",
        inputSnapshot: {},
        priceSnapshot: {},
        nextRunAt: new Date(),
      })
      .returning();
    const [second] = await db
      .insert(runSteps)
      .values({
        runId: run.id,
        stepKey: "second",
        orderIndex: 1,
        skillVersionId: downstream.version.id,
        status: "pending",
        inputSnapshot: {},
        priceSnapshot: {},
        nextRunAt: new Date(Date.now() + 3_600_000),
      })
      .returning();
    if (!first || !second) throw new Error("创建测试步骤失败");

    const task = await insertTask(user.id, run.id, "上游图片");
    await db.update(runSteps).set({ aiTaskId: task.id }).where(eq(runSteps.id, first.id));

    // 先持有租约避免常驻 worker 抢走测试步骤；随后用同一 workerId 续租领取。
    await renewInlineLease(run.id);
    const workerId = inlineLeaseOwner(run.id);

    const done = await finishTaskRow(task.id, {
      state: "succeeded",
      assets: [{ url: "https://cdn.test/up.png" }],
      message: "上游完成",
    });
    await onAiTaskFinished(done);

    const [resumedFirst] = await db
      .select()
      .from(runSteps)
      .where(eq(runSteps.id, first.id))
      .limit(1);
    expect(resumedFirst?.status).toBe("succeeded");

    const stolen = await claimDueRunSteps(`other-${ctx.suffix}`, 5, {
      runIds: [run.id],
    });
    expect(stolen.some((row) => row.id === second.id)).toBe(false);

    const claimed = await claimDueRunSteps(workerId, 5, { runIds: [run.id] });
    const claimedSecond = claimed.find((row) => row.id === second.id);
    expect(claimedSecond?.leaseOwner).toBe(workerId);

    await processDueRunStep(workerId, claimedSecond!, {
      callModel: async () => JSON.stringify({ text: "下游完成" }),
    });

    const summary = await getRunSummary(user.id, run.id);
    expect(summary.status).toBe("succeeded");
    expect(summary.steps.map((step) => step.status)).toEqual(["succeeded", "succeeded"]);
    expect(summary.output).toEqual({ text: "下游完成" });
  }, 60_000);
});
