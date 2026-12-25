import { afterAll, describe, expect, it } from "vitest";

import {
  createSkill,
  createSkillDraft,
  getActiveSkillVersion,
  publishSkillVersion,
  rollbackSkillVersion,
  updateSkillDraft,
} from "@/server/skills/versioning";

import { TestContext } from "./helpers";

const ctx = new TestContext();
const adminId = "zz_test_admin";

afterAll(async () => {
  await ctx.cleanup();
});

describe("Skill 版本服务", () => {
  it("创建草稿、发布、发布后冻结、回滚", async () => {
    const created = await createSkill({
      slug: ctx.name("skill_flow"),
      name: "测试 Skill",
      category: "copy",
      createdBy: adminId,
      content: {
        executorType: "atomic",
        systemPrompt: "第一版系统提示词",
        inputSchema: { type: "object", properties: { text: { type: "string" } } },
        billingKey: "test_copy",
      },
    });
    ctx.trackSkillId(created.skill.id);

    expect(created.skill.status).toBe("draft");
    expect(created.skill.activeVersion).toBe(0);
    expect(created.version.version).toBe(1);
    expect(created.version.status).toBe("draft");

    const published = await publishSkillVersion(created.skill.id, 1, adminId);
    expect(published.skill.status).toBe("published");
    expect(published.skill.activeVersion).toBe(1);
    expect(published.version.status).toBe("published");

    await expect(
      updateSkillDraft(created.version.id, { systemPrompt: "直接改已发布版本" }, adminId),
    ).rejects.toMatchObject({ code: "VERSION_IMMUTABLE" });

    const draft = await createSkillDraft(created.skill.id, { createdBy: adminId });
    expect(draft.version).toBe(2);
    expect(draft.status).toBe("draft");
    expect(draft.systemPrompt).toBe("第一版系统提示词");
    expect(draft.inputSchema).toEqual({
      type: "object",
      properties: { text: { type: "string" } },
    });

    const edited = await updateSkillDraft(
      draft.id,
      { systemPrompt: "第二版系统提示词", maxAttempts: 3 },
      adminId,
    );
    expect(edited.systemPrompt).toBe("第二版系统提示词");
    expect(edited.maxAttempts).toBe(3);

    const publishedV2 = await publishSkillVersion(created.skill.id, 2, adminId);
    expect(publishedV2.skill.activeVersion).toBe(2);
    expect(publishedV2.version.status).toBe("published");

    const activeV2 = await getActiveSkillVersion(created.skill.id);
    expect(activeV2?.version.version).toBe(2);
    expect(activeV2?.version.systemPrompt).toBe("第二版系统提示词");

    const rolledBack = await rollbackSkillVersion(created.skill.id, 1, adminId);
    expect(rolledBack.skill.activeVersion).toBe(1);
    expect(rolledBack.version.version).toBe(1);
    expect(rolledBack.version.status).toBe("published");

    const activeV1 = await getActiveSkillVersion(created.skill.id);
    expect(activeV1?.version.version).toBe(1);
    expect(activeV1?.version.systemPrompt).toBe("第一版系统提示词");
  });

  it("不允许重复 slug，也不允许回滚到草稿", async () => {
    const slug = ctx.name("skill_dup");
    const created = await createSkill({
      slug,
      name: "重复校验",
      createdBy: adminId,
    });
    ctx.trackSkillId(created.skill.id);

    await expect(
      createSkill({ slug, name: "另一个 Skill", createdBy: adminId }),
    ).rejects.toMatchObject({ code: "SLUG_CONFLICT" });

    await expect(
      rollbackSkillVersion(created.skill.id, 1, adminId),
    ).rejects.toMatchObject({ code: "VERSION_STATE_INVALID" });
  });

  it("内置处理器必须填写 processor_key 才能发布", async () => {
    const created = await createSkill({
      slug: ctx.name("skill_processor"),
      name: "处理器校验",
      createdBy: adminId,
      content: { executorType: "builtin_processor" },
    });
    ctx.trackSkillId(created.skill.id);

    await expect(
      publishSkillVersion(created.skill.id, 1, adminId),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});
