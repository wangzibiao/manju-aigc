import { afterAll, describe, expect, it } from "vitest";

import {
  createDictionary,
  createDictionaryDraft,
  publishDictionaryVersion,
  updateDictionaryDraft,
} from "@/server/dictionaries/store";
import { createSkillRun } from "@/server/runs/create";
import { executeAtomicStep } from "@/server/runs/execute";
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
    slug: ctx.name(`run_skill_${skillSeq++}`),
    name: "运行测试 Skill",
    createdBy: adminId,
    content,
  });
  ctx.trackSkillId(created.skill.id);
  await publishSkillVersion(created.skill.id, 1, adminId);
  return created.skill;
}

describe("Run 创建与 atomic 执行", () => {
  it("创建 Run 时冻结字典快照，执行时渲染 Prompt 并写回输出", async () => {
    const user = await ctx.createUser("run_ok");
    const namespace = ctx.name("run_dict");
    const key = ctx.name("tone");

    const dictionary = await createDictionary({
      namespace,
      key,
      createdBy: adminId,
      payload: { tone: "温暖" },
    });
    ctx.trackDictionaryId(dictionary.dictionary.id);
    await publishDictionaryVersion(dictionary.dictionary.id, 1, adminId);

    const skill = await publishedSkill({
      executorType: "atomic",
      inputSchema: {
        type: "object",
        required: ["topic"],
        properties: { topic: { type: "string", minLength: 1 } },
      },
      outputSchema: {
        type: "object",
        required: ["text"],
        properties: { text: { type: "string" } },
      },
      systemPrompt: "你是电商文案助手。",
      userPromptTemplate: `请围绕{{topic}}写一句文案，语气要求：{{dict.${namespace}[${key}].tone}}`,
    });

    const created = await createSkillRun({
      userId: user.id,
      skillSlug: skill.slug,
      inputs: { topic: "挂耳咖啡" },
      idempotencyKey: `run-${ctx.suffix}-a`,
    });
    ctx.trackRunId(created.run.id);
    expect(created.run.status).toBe("queued");
    expect(created.estimatePoints).toBe(0);
    expect(created.steps).toHaveLength(1);
    expect(created.steps[0]?.status).toBe("pending");

    const draft = await createDictionaryDraft(dictionary.dictionary.id, {
      createdBy: adminId,
    });
    await updateDictionaryDraft(draft.id, { payload: { tone: "热烈" } });
    await publishDictionaryVersion(dictionary.dictionary.id, 2, adminId);

    let seenPrompt = "";
    const summary = await executeAtomicStep(user.id, created.run.id, {
      callModel: async (input) => {
        seenPrompt = input.userPrompt;
        return JSON.stringify({ text: "一杯挂耳，香气刚好。" });
      },
    });

    expect(seenPrompt).toContain("挂耳咖啡");
    expect(seenPrompt).toContain("温暖");
    expect(summary.status).toBe("succeeded");
    expect(summary.steps[0]?.status).toBe("succeeded");
    expect(summary.steps[0]?.output).toEqual({ text: "一杯挂耳，香气刚好。" });
    expect(summary.output).toEqual({ text: "一杯挂耳，香气刚好。" });
  });

  it("相同幂等键返回同一个 Run，参数不同则拒绝", async () => {
    const user = await ctx.createUser("run_idem");
    const skill = await publishedSkill({
      executorType: "atomic",
      inputSchema: {
        type: "object",
        required: ["topic"],
        properties: { topic: { type: "string" } },
      },
      outputSchema: { type: "object", properties: { text: { type: "string" } } },
      userPromptTemplate: "用一句话介绍{{topic}}",
    });

    const key = `run-${ctx.suffix}-idem`;
    const first = await createSkillRun({
      userId: user.id,
      skillSlug: skill.slug,
      inputs: { topic: "咖啡" },
      idempotencyKey: key,
    });
    ctx.trackRunId(first.run.id);

    const second = await createSkillRun({
      userId: user.id,
      skillSlug: skill.slug,
      inputs: { topic: "咖啡" },
      idempotencyKey: key,
    });
    expect(second.run.id).toBe(first.run.id);

    await expect(
      createSkillRun({
        userId: user.id,
        skillSlug: skill.slug,
        inputs: { topic: "茶" },
        idempotencyKey: key,
      }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });

  it("输入不满足 Schema 时拒绝创建 Run", async () => {
    const user = await ctx.createUser("run_invalid");
    const skill = await publishedSkill({
      executorType: "atomic",
      inputSchema: {
        type: "object",
        required: ["topic"],
        properties: { topic: { type: "string", minLength: 2 } },
      },
      userPromptTemplate: "介绍{{topic}}",
    });

    await expect(
      createSkillRun({
        userId: user.id,
        skillSlug: skill.slug,
        inputs: { topic: "茶" },
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});
