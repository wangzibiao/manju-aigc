import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { aiTasks } from "@/server/db/schema";
import { driveRun } from "@/server/runs/drive";
import { getRunSummary } from "@/server/runs/create";
import { renewInlineLease } from "@/server/runs/lease";
import { onAiTaskFinished } from "@/server/runs/resume";
import { createScenarioRun } from "@/server/scenarios/run";
import { createScenario, publishScenarioVersion } from "@/server/scenarios/store";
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

const INPUT_SCHEMA = {
  type: "object",
  properties: {
    seed: { type: "string" },
    a: { type: "string" },
    b: { type: "string" },
  },
};

const OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    value: { type: "string" },
    flag: { type: "string" },
  },
};

async function nodeSkill(token: string, extra: Partial<SkillVersionContent> = {}) {
  const created = await createSkill({
    slug: ctx.name(`dag_skill_${skillSeq++}`),
    name: `DAG 节点 ${token}`,
    createdBy: adminId,
    content: {
      executorType: "atomic",
      inputSchema: INPUT_SCHEMA,
      outputSchema: OUTPUT_SCHEMA,
      systemPrompt: `节点 ${token}`,
      userPromptTemplate: `${token}`,
      ...extra,
    },
  });
  ctx.trackSkillId(created.skill.id);
  await publishSkillVersion(created.skill.id, 1, adminId);
  return created;
}

async function scenarioOf(stepsConfig: unknown[]) {
  const created = await createScenario({
    slug: ctx.name(`dag_scenario_${skillSeq++}`),
    title: "DAG 测试场景",
    createdBy: adminId,
    content: { executionMode: "composite_dag", stepsConfig },
  });
  ctx.trackScenarioId(created.scenario.id);
  await publishScenarioVersion(created.scenario.id, 1, adminId);
  return created;
}

function step(skillVersion: number, skillSlug: string, extra: Record<string, unknown>) {
  return { skillSlug, skillVersion, ...extra };
}

function model(log: string[]) {
  return async (input: { userPrompt: string }) => {
    log.push(input.userPrompt);
    const token = input.userPrompt.split(" ")[0] ?? "";
    if (token === "GATE") return JSON.stringify({ value: "gate", flag: "no" });
    if (token === "EMPTY") return JSON.stringify({ value: "" });
    return JSON.stringify({ value: `${token.toLowerCase()}-ok`, flag: "yes" });
  };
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

describe("composite_dag 场景执行", () => {
  it("菱形依赖按依赖就绪执行，join 能读取两个分支输出", async () => {
    const user = await ctx.createUser("dag_diamond");
    const root = await nodeSkill("ROOT");
    const left = await nodeSkill("LEFT");
    const right = await nodeSkill("RIGHT");
    const join = await nodeSkill("JOIN");
    const version = (skill: { version: { version: number } }) => skill.version.version;

    const scenario = await scenarioOf([
      step(version(root), root.skill.slug, {
        stepKey: "root",
        dependsOn: [],
        inputs: { seed: "$input.seed" },
      }),
      step(version(left), left.skill.slug, {
        stepKey: "left",
        dependsOn: ["root"],
        inputs: { a: "$steps.root.value" },
      }),
      step(version(right), right.skill.slug, {
        stepKey: "right",
        dependsOn: ["root"],
        inputs: { b: "$steps.root.value" },
      }),
      step(version(join), join.skill.slug, {
        stepKey: "join",
        dependsOn: ["left", "right"],
        inputs: { a: "$steps.left.value", b: "$steps.right.value" },
      }),
    ]);

    const created = await createScenarioRun({
      userId: user.id,
      scenarioSlug: scenario.scenario.slug,
      inputs: { seed: "bean" },
      idempotencyKey: `dag-${ctx.suffix}-diamond`,
    });
    ctx.trackRunId(created.run.id);

    const log: string[] = [];
    const summary = await driveRun(user.id, created.run.id, { callModel: model(log) });

    expect(summary.status).toBe("succeeded");
    expect(summary.steps.map((row) => row.status)).toEqual([
      "succeeded",
      "succeeded",
      "succeeded",
      "succeeded",
    ]);
    expect(log[0]).toContain("ROOT");
    expect(log).toHaveLength(4);
    expect(log[3]).toContain("JOIN");
    expect(summary.output).toMatchObject({ value: "join-ok" });
  }, 120_000);

  it("条件未命中时跳过步骤及其下游，Run 仍成功", async () => {
    const user = await ctx.createUser("dag_condition");
    const gate = await nodeSkill("GATE");
    const yes = await nodeSkill("YES");
    const afterYes = await nodeSkill("AFTERYES");
    const no = await nodeSkill("NO");
    const afterNo = await nodeSkill("AFTERNO");
    const version = (skill: { version: { version: number } }) => skill.version.version;

    const scenario = await scenarioOf([
      step(version(gate), gate.skill.slug, {
        stepKey: "gate",
        dependsOn: [],
        inputs: {},
      }),
      step(version(yes), yes.skill.slug, {
        stepKey: "yes",
        dependsOn: ["gate"],
        when: { step: "gate", path: "flag", equals: "yes" },
        inputs: { a: "$steps.gate.value" },
      }),
      step(version(afterYes), afterYes.skill.slug, {
        stepKey: "after_yes",
        dependsOn: ["yes"],
        inputs: {},
      }),
      step(version(no), no.skill.slug, {
        stepKey: "no",
        dependsOn: ["gate"],
        when: { step: "gate", path: "flag", notEmpty: true },
        inputs: { b: "$steps.gate.value" },
      }),
      step(version(afterNo), afterNo.skill.slug, {
        stepKey: "after_no",
        dependsOn: ["no"],
        inputs: {},
      }),
    ]);

    const created = await createScenarioRun({
      userId: user.id,
      scenarioSlug: scenario.scenario.slug,
      inputs: {},
      idempotencyKey: `dag-${ctx.suffix}-condition`,
    });
    ctx.trackRunId(created.run.id);

    const log: string[] = [];
    const summary = await driveRun(user.id, created.run.id, { callModel: model(log) });

    expect(summary.status).toBe("succeeded");
    const byKey = Object.fromEntries(summary.steps.map((row) => [row.stepKey, row]));
    expect(byKey.gate?.status).toBe("succeeded");
    expect(byKey.yes?.status).toBe("skipped");
    expect(byKey.after_yes?.status).toBe("skipped");
    expect(byKey.no?.status).toBe("succeeded");
    expect(byKey.after_no?.status).toBe("succeeded");
    expect(byKey.yes?.chargedPoints).toBe(0);
    expect(log.some((prompt) => prompt.includes("YES"))).toBe(false);
  }, 120_000);

  it("异步分支挂起后继续执行同级步骤，任务完成后推进下游", async () => {
    const user = await ctx.createUser("dag_async");
    await ctx.fundUser(user.id, 8);
    const asyncSkill = await nodeSkill("IMG", {
      inputSchema: {},
      outputSchema: { type: "object", properties: { assets: { type: "array" } } },
      capabilityBindings: { image: { capability: "image.generate" } },
    });
    const staticSkill = await nodeSkill("TEXT");
    const joinSkill = await nodeSkill("JOINASYNC");
    const version = (skill: { version: { version: number } }) => skill.version.version;

    const scenario = await scenarioOf([
      step(version(asyncSkill), asyncSkill.skill.slug, {
        stepKey: "img",
        dependsOn: [],
        inputs: {},
      }),
      step(version(staticSkill), staticSkill.skill.slug, {
        stepKey: "text",
        dependsOn: [],
        inputs: {},
      }),
      step(version(joinSkill), joinSkill.skill.slug, {
        stepKey: "join_async",
        dependsOn: ["img", "text"],
        inputs: { a: "$steps.text.value" },
      }),
    ]);

    const created = await createScenarioRun({
      userId: user.id,
      scenarioSlug: scenario.scenario.slug,
      inputs: {},
      idempotencyKey: `dag-${ctx.suffix}-async`,
    });
    ctx.trackRunId(created.run.id);

    let taskId = 0;
    const log: string[] = [];
    const waiting = await driveRun(user.id, created.run.id, {
      callModel: model(log),
      enqueueAsync: async (input) => {
        const task = await insertTask(input.userId, input.runId, input.prompt);
        taskId = task.id;
        return { id: task.id };
      },
    });

    const waitingByKey = Object.fromEntries(waiting.steps.map((row) => [row.stepKey, row]));
    expect(waiting.status).toBe("running");
    expect(waitingByKey.img?.status).toBe("waiting_async");
    expect(waitingByKey.img?.chargedPoints).toBe(8);
    expect(waitingByKey.text?.status).toBe("succeeded");
    expect(waitingByKey.join_async?.status).toBe("pending");
    expect(log.some((prompt) => prompt.includes("TEXT"))).toBe(true);

    // 下一次由测试内联驱动前先持有租约，避免本机常驻 RunWorker 抢走下游步骤。
    await renewInlineLease(created.run.id);
    const [finished] = await db
      .update(aiTasks)
      .set({
        state: "succeeded",
        assets: [{ url: "https://cdn.test/dag.png", mime: "image/png" }],
        message: "完成",
        pointsCharged: 0,
        finishedAt: new Date(),
        nextPollAt: null,
        progress: 100,
      })
      .where(eq(aiTasks.id, taskId))
      .returning();
    if (!finished) throw new Error("更新任务失败");
    await onAiTaskFinished(finished);
    await driveRun(user.id, created.run.id, { callModel: model(log) });

    const summary = await getRunSummary(user.id, created.run.id);
    const byKey = Object.fromEntries(summary.steps.map((row) => [row.stepKey, row]));
    expect(summary.status).toBe("succeeded");
    expect(byKey.img?.status).toBe("succeeded");
    expect(byKey.join_async?.status).toBe("succeeded");
  }, 120_000);

  it("循环步骤在 until 命中后结束，下游只执行一次", async () => {
    const user = await ctx.createUser("dag_loop");
    const loopSkill = await nodeSkill("LOOP");
    const afterSkill = await nodeSkill("AFTERLOOP");
    const version = (skill: { version: { version: number } }) => skill.version.version;

    const scenario = await scenarioOf([
      step(version(loopSkill), loopSkill.skill.slug, {
        stepKey: "loop_s",
        dependsOn: [],
        inputs: {},
        loop: { max: 8, until: { step: "loop_s", path: "flag", equals: "yes" } },
      }),
      step(version(afterSkill), afterSkill.skill.slug, {
        stepKey: "after_loop",
        dependsOn: ["loop_s"],
        inputs: { a: "$steps.loop_s.value" },
      }),
    ]);

    const created = await createScenarioRun({
      userId: user.id,
      scenarioSlug: scenario.scenario.slug,
      inputs: {},
      idempotencyKey: `dag-${ctx.suffix}-loop`,
    });
    ctx.trackRunId(created.run.id);

    let calls = 0;
    const log: string[] = [];
    const summary = await driveRun(user.id, created.run.id, {
      maxSteps: 10,
      callModel: async (input) => {
        log.push(input.userPrompt);
        calls += 1;
        return JSON.stringify({ value: `iter-${calls}`, flag: calls >= 3 ? "yes" : "no" });
      },
    });

    expect(summary.status).toBe("succeeded");
    const byKey = Object.fromEntries(summary.steps.map((row) => [row.stepKey, row]));
    expect(byKey.loop_s?.attempt).toBe(3);
    expect(byKey.loop_s?.output).toMatchObject({ value: "iter-3", flag: "yes" });
    expect(byKey.after_loop?.status).toBe("succeeded");
    expect(byKey.after_loop?.output).toMatchObject({ value: "iter-4" });
    expect(log).toHaveLength(4);
    expect(log.filter((prompt) => prompt === "LOOP")).toHaveLength(3);
    expect(log.filter((prompt) => prompt === "AFTERLOOP")).toHaveLength(1);
  }, 120_000);

  it("循环次数超过上限时拒绝场景", async () => {
    const skill = await nodeSkill("LOOPVAL");
    await expect(
      scenarioOf([
        step(skill.version.version, skill.skill.slug, {
          stepKey: "a",
          dependsOn: [],
          inputs: {},
          loop: { max: 9 },
        }),
      ]),
    ).rejects.toThrow("循环次数");
  });

  it("拒绝环路、未知依赖与未知条件步骤", async () => {
    const skill = await nodeSkill("VAL");
    const version = skill.version.version;
    const slug = skill.skill.slug;

    await expect(
      scenarioOf([
        step(version, slug, { stepKey: "a", dependsOn: ["b"], inputs: {} }),
        step(version, slug, { stepKey: "b", dependsOn: ["a"], inputs: {} }),
      ]),
    ).rejects.toThrow("环路");

    await expect(
      scenarioOf([step(version, slug, { stepKey: "a", dependsOn: ["ghost"], inputs: {} })]),
    ).rejects.toThrow("不存在的步骤");

    await expect(
      scenarioOf([
        step(version, slug, {
          stepKey: "a",
          dependsOn: [],
          when: { step: "ghost", exists: true },
          inputs: {},
        }),
      ]),
    ).rejects.toThrow("不存在的步骤");
  });
});
