import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { aiTasks, apiMethods, runSteps, runs } from "@/server/db/schema";
import { cancelRun } from "@/server/runs/cancel";
import { createSkillRun, getRunSummary } from "@/server/runs/create";
import { executeAtomicStep } from "@/server/runs/execute";
import { renewInlineLease } from "@/server/runs/lease";
import { retryRunStep } from "@/server/runs/retry";
import {
  createSkill,
  publishSkillVersion,
  type SkillVersionContent,
} from "@/server/skills/versioning";
import { adjustUserPoints, findUserById } from "@/server/user-store";

import { TestContext } from "./helpers";

const ctx = new TestContext();
const adminId = "zz_test_admin";
let skillSeq = 0;
const billingIds: number[] = [];

afterAll(async () => {
  if (billingIds.length) {
    await db.delete(apiMethods).where(inArray(apiMethods.id, billingIds));
  }
  await ctx.cleanup();
});

async function publishedSkill(content: SkillVersionContent) {
  const created = await createSkill({
    slug: ctx.name(`bill_skill_${skillSeq++}`),
    name: "计费测试 Skill",
    createdBy: adminId,
    content,
  });
  ctx.trackSkillId(created.skill.id);
  await publishSkillVersion(created.skill.id, 1, adminId);
  return created;
}

async function priceRow(points: number): Promise<string> {
  const tool = ctx.name(`price_${billingIds.length}`);
  const [row] = await db
    .insert(apiMethods)
    .values({
      key: tool,
      name: tool,
      type: "text",
      billingMode: "per_call",
      point: points,
      unit: "次",
      status: 1,
      syncSource: "custom",
    })
    .returning();
  if (!row) throw new Error("创建接口方法失败");
  billingIds.push(row.id);
  return tool;
}

async function fundedUser(label: string, points: number) {
  const user = await ctx.createUser(label);
  await adjustUserPoints({
    userId: user.id,
    points,
    scene: "recharge",
    remark: "测试充值",
  });
  return user;
}

async function manualRun(
  userId: number,
  input: {
    steps: Array<{ stepKey: string; versionId: number; status?: string; nextRunAt?: Date }>;
  },
) {
  const [run] = await db
    .insert(runs)
    .values({
      userId,
      kind: "skill",
      status: "queued",
      manifestSnapshot: { schemaVersion: 1, dictionaries: {} },
      inputs: {},
    })
    .returning();
  if (!run) throw new Error("创建测试 Run 失败");
  ctx.trackRunId(run.id);

  const steps = [];
  for (let index = 0; index < input.steps.length; index += 1) {
    const item = input.steps[index]!;
    const [step] = await db
      .insert(runSteps)
      .values({
        runId: run.id,
        stepKey: item.stepKey,
        orderIndex: index,
        skillVersionId: item.versionId,
        status: item.status ?? "pending",
        inputSnapshot: {},
        priceSnapshot: {},
        nextRunAt: item.nextRunAt ?? new Date(),
      })
      .returning();
    if (!step) throw new Error("创建测试步骤失败");
    steps.push(step);
  }
  await renewInlineLease(run.id);
  return { run, steps };
}

describe("计费台账、重试与取消", () => {
  it("执行失败时预扣并在同一账本退款", async () => {
    const tool = await priceRow(7);
    const user = await fundedUser("bill_fail", 20);
    const skill = await publishedSkill({
      executorType: "atomic",
      billingKey: tool,
      userPromptTemplate: "计费失败测试",
    });

    const created = await createSkillRun({
      userId: user.id,
      skillSlug: skill.skill.slug,
      inputs: {},
      idempotencyKey: `bill-${ctx.suffix}-fail`,
    });
    ctx.trackRunId(created.run.id);

    const summary = await executeAtomicStep(user.id, created.run.id, {
      callModel: async () => {
        throw new Error("模型调用失败");
      },
    });

    expect(summary.status).toBe("failed");
    expect(summary.steps[0]?.chargedPoints).toBe(7);
    expect(summary.steps[0]?.refundedPoints).toBe(7);
    expect(summary.ledger.map((entry) => entry.entryType)).toEqual(["charge", "refund"]);
    expect(summary.ledger.map((entry) => entry.points)).toEqual([-7, 7]);
    expect((await findUserById(user.id))?.points).toBe(20);
  }, 60_000);

  it("执行成功时预扣保留，Run 实际点数与流水一致", async () => {
    const tool = await priceRow(5);
    const user = await fundedUser("bill_ok", 15);
    const skill = await publishedSkill({
      executorType: "atomic",
      billingKey: tool,
      outputSchema: { type: "object", properties: { text: { type: "string" } } },
      userPromptTemplate: "计费成功测试",
    });

    const created = await createSkillRun({
      userId: user.id,
      skillSlug: skill.skill.slug,
      inputs: {},
      idempotencyKey: `bill-${ctx.suffix}-ok`,
    });
    ctx.trackRunId(created.run.id);

    const summary = await executeAtomicStep(user.id, created.run.id, {
      callModel: async () => JSON.stringify({ text: "完成" }),
    });

    expect(summary.status).toBe("succeeded");
    expect(summary.actualPoints).toBe(5);
    expect(summary.steps[0]?.chargedPoints).toBe(5);
    expect(summary.ledger).toHaveLength(1);
    expect(summary.ledger[0]?.entryType).toBe("charge");
    expect((await findUserById(user.id))?.points).toBe(10);
  }, 60_000);

  it("失败步骤重试会开启新 attempt 并重新预扣", async () => {
    const tool = await priceRow(5);
    const user = await fundedUser("bill_retry", 15);
    const skill = await publishedSkill({
      executorType: "atomic",
      billingKey: tool,
      userPromptTemplate: "重试测试",
    });

    const created = await createSkillRun({
      userId: user.id,
      skillSlug: skill.skill.slug,
      inputs: {},
      idempotencyKey: `bill-${ctx.suffix}-retry`,
    });
    ctx.trackRunId(created.run.id);

    await executeAtomicStep(user.id, created.run.id, {
      callModel: async () => {
        throw new Error("第一次失败");
      },
    });
    expect((await findUserById(user.id))?.points).toBe(15);

    const retried = await retryRunStep(user.id, created.run.id, "main");
    expect(retried.status).toBe("running");
    expect(retried.steps[0]?.status).toBe("pending");
    expect(retried.steps[0]?.attempt).toBe(2);
    expect(retried.steps[0]?.chargedPoints).toBe(0);

    await renewInlineLease(created.run.id);
    const done = await executeAtomicStep(user.id, created.run.id, {
      callModel: async () => "第二次成功",
    });
    expect(done.status).toBe("succeeded");
    expect(done.steps[0]?.chargedPoints).toBe(5);
    expect(done.ledger.map((entry) => entry.entryType)).toEqual([
      "charge",
      "refund",
      "charge",
    ]);
    expect((await findUserById(user.id))?.points).toBe(10);
  }, 90_000);

  it("重跑已完成步骤需确认，下游标 stale 后可手动恢复", async () => {
    const user = await ctx.createUser("bill_stale");
    const skill = await publishedSkill({
      executorType: "atomic",
      outputSchema: { type: "object", properties: { text: { type: "string" } } },
      userPromptTemplate: "步骤执行",
    });
    const { run } = await manualRun(user.id, {
      steps: [
        { stepKey: "first", versionId: skill.version.id },
        { stepKey: "second", versionId: skill.version.id, nextRunAt: new Date(Date.now() + 3_600_000) },
      ],
    });

    await executeAtomicStep(user.id, run.id, {
      stepKey: "first",
      callModel: async () => JSON.stringify({ text: "第一版" }),
    });
    await executeAtomicStep(user.id, run.id, {
      stepKey: "second",
      callModel: async () => JSON.stringify({ text: "下游" }),
    });
    expect((await getRunSummary(user.id, run.id)).status).toBe("succeeded");

    await expect(
      retryRunStep(user.id, run.id, "first"),
    ).rejects.toMatchObject({ code: "RECHARGE_CONFIRM_REQUIRED" });

    const retried = await retryRunStep(user.id, run.id, "first", {
      confirmRecharge: true,
    });
    const retriedFirst = retried.steps.find((step) => step.stepKey === "first");
    const staleSecond = retried.steps.find((step) => step.stepKey === "second");
    expect(retried.status).toBe("running");
    expect(retriedFirst?.status).toBe("pending");
    expect(retriedFirst?.output).toEqual({});
    expect(staleSecond?.status).toBe("stale");

    await renewInlineLease(run.id);
    const resumed = await retryRunStep(user.id, run.id, "first", {
      continueDownstream: true,
    });
    expect(resumed.steps.find((step) => step.stepKey === "second")?.status).toBe(
      "pending",
    );
  }, 90_000);

  it("取消运行会终止等待中的异步步骤并退款", async () => {
    const tool = await priceRow(6);
    const user = await fundedUser("bill_cancel", 12);
    const skill = await publishedSkill({
      executorType: "atomic",
      billingKey: tool,
      outputSchema: {
        type: "object",
        required: ["assets"],
        properties: { assets: { type: "array" } },
      },
      userPromptTemplate: "取消测试",
      capabilityBindings: { image: { capability: "image.generate" } },
    });

    const created = await createSkillRun({
      userId: user.id,
      skillSlug: skill.skill.slug,
      inputs: {},
      idempotencyKey: `bill-${ctx.suffix}-cancel`,
    });
    ctx.trackRunId(created.run.id);

    let taskId = 0;
    await executeAtomicStep(user.id, created.run.id, {
      enqueueAsync: async (input) => {
        const [task] = await db
          .insert(aiTasks)
          .values({
            userId: input.userId,
            type: "image",
            provider: "local",
            state: "running",
            prompt: input.prompt,
            options: {},
            source: "run",
            sourceId: String(input.runId),
            runId: input.runId,
          })
          .returning();
        if (!task) throw new Error("创建测试任务失败");
        taskId = task.id;
        return { id: task.id };
      },
    });

    const canceled = await cancelRun(user.id, created.run.id);
    expect(canceled.status).toBe("canceled");
    expect(canceled.steps[0]?.status).toBe("canceled");
    expect(canceled.steps[0]?.refundedPoints).toBe(6);
    expect((await findUserById(user.id))?.points).toBe(12);

    const [task] = await db.select().from(aiTasks).where(eq(aiTasks.id, taskId)).limit(1);
    expect(task?.state).toBe("canceled");
  }, 60_000);
});
