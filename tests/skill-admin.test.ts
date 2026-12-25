import { afterAll, describe, expect, it } from "vitest";

import {
  createDictionary,
  createDictionaryDraft,
  deleteDictionary,
  getActiveDictionary,
  getDictionaryById,
  listDictionaries,
  listDictionaryVersions,
  offlineDictionary,
  onlineDictionary,
  publishDictionaryVersion,
  rollbackDictionaryVersion,
  snapshotDictionaries,
  updateDictionaryDraft,
  updateDictionaryMeta,
} from "@/server/dictionaries/store";
import { createSkillRun } from "@/server/runs/create";
import {
  createScenario,
  createScenarioDraft,
  listScenarioVersions,
  listScenarios,
  publishScenarioVersion,
  rollbackScenarioVersion,
  updateScenarioDraft,
} from "@/server/scenarios/store";
import {
  createSkill,
  createSkillDraft,
  deleteSkill,
  getActiveSkillVersion,
  getSkill,
  listSkillVersions,
  listSkills,
  offlineSkill,
  onlineSkill,
  publishSkillVersion,
  rollbackSkillVersion,
  updateSkillDraft,
  updateSkillMeta,
} from "@/server/skills/versioning";

import { TestContext } from "./helpers";

const ctx = new TestContext();
const adminId = "zz_test_admin";

afterAll(async () => {
  await ctx.cleanup();
});

describe("Skill/场景/字典后台", () => {
  it("Skill 可创建、搜索、发布、改草稿、回滚", async () => {
    const slug = ctx.name("skill");
    const created = await createSkill({
      slug,
      name: `测试技能 ${ctx.suffix}`,
      category: "copy",
      createdBy: adminId,
      content: {
        executorType: "atomic",
        systemPrompt: "你是电商文案助手",
        userPromptTemplate: "为 {{productName}} 写标题",
        inputSchema: { type: "object", properties: { productName: { type: "string" } } },
        outputSchema: { type: "object", properties: { title: { type: "string" } } },
        billingKey: "copy_generate",
      },
    });
    ctx.trackSkillId(created.skill.id);

    const found = await listSkills({ keyword: ctx.suffix, status: "draft" });
    expect(found.map((row) => row.slug)).toContain(slug);

    await publishSkillVersion(created.skill.id, 1, adminId);
    const published = await listSkills({ keyword: slug, status: "published" });
    expect(published[0]).toMatchObject({ slug, activeVersion: 1 });

    const draft = await createSkillDraft(created.skill.id, { createdBy: adminId });
    expect(draft.version).toBe(2);
    const updated = await updateSkillDraft(
      draft.id,
      { systemPrompt: "第二版提示词", billingKey: "copy_generate" },
      adminId,
    );
    expect(updated.systemPrompt).toBe("第二版提示词");

    await publishSkillVersion(created.skill.id, 2, adminId);
    const result = await rollbackSkillVersion(created.skill.id, 1, adminId);
    expect(result.skill.activeVersion).toBe(1);
    expect(result.version.status).toBe("published");
  });

  it("场景可编排、改草稿、发布与回滚", async () => {
    const skillSlug = ctx.name("scene_skill");
    const skill = await createSkill({
      slug: skillSlug,
      name: `场景技能 ${ctx.suffix}`,
      createdBy: adminId,
      content: { executorType: "atomic", outputSchema: { type: "object" } },
    });
    ctx.trackSkillId(skill.skill.id);
    await publishSkillVersion(skill.skill.id, 1, adminId);

    const scenarioSlug = ctx.name("scenario");
    const created = await createScenario({
      slug: scenarioSlug,
      title: `测试场景 ${ctx.suffix}`,
      category: "ecom",
      createdBy: adminId,
      content: {
        executionMode: "sequence",
        maxPoints: 10,
        stepsConfig: [
          {
            stepKey: "vision",
            skillSlug,
            skillVersion: 1,
            inputs: { imageUrl: "$input.imageUrl" },
          },
        ],
      },
    });
    ctx.trackScenarioId(created.scenario.id);

    const listed = await listScenarios({ keyword: ctx.suffix, status: "draft" });
    expect(listed.map((row) => row.slug)).toContain(scenarioSlug);

    const draft1 = await updateScenarioDraft(
      created.version.id,
      { maxPoints: 20 },
      adminId,
    );
    expect(draft1.maxPoints).toBe(20);

    await publishScenarioVersion(created.scenario.id, 1, adminId);
    const draft2 = await createScenarioDraft(created.scenario.id, adminId);
    expect(draft2.version).toBe(2);
    expect(draft2.maxPoints).toBe(20);

    await updateScenarioDraft(draft2.id, { maxPoints: 30 }, adminId);
    await publishScenarioVersion(created.scenario.id, 2, adminId);

    const versions = await listScenarioVersions(created.scenario.id);
    expect(versions.map((row) => row.version)).toEqual([2, 1]);

    const rolled = await rollbackScenarioVersion(created.scenario.id, 1, adminId);
    expect(rolled.scenario.activeVersion).toBe(1);
    expect(rolled.version.status).toBe("published");
  });

  it("字典可创建、搜索、发布、改草稿与回滚", async () => {
    const namespace = ctx.name("admin_ns");
    const key = ctx.name("tone");
    const created = await createDictionary({
      namespace,
      key,
      label: "测试语气字典",
      createdBy: adminId,
      payload: { tone: "第一版" },
    });
    ctx.trackDictionaryId(created.dictionary.id);

    const listed = await listDictionaries({ keyword: ctx.suffix, status: "draft" });
    expect(listed.map((row) => row.id)).toContain(created.dictionary.id);

    await publishDictionaryVersion(created.dictionary.id, 1, adminId);
    const draft = await createDictionaryDraft(created.dictionary.id, { createdBy: adminId });
    expect(draft.version).toBe(2);
    await updateDictionaryDraft(draft.id, { payload: { tone: "第二版" } });
    await publishDictionaryVersion(created.dictionary.id, 2, adminId);

    const rolled = await rollbackDictionaryVersion(created.dictionary.id, 1, adminId);
    expect(rolled.dictionary.activeVersion).toBe(1);
    expect(rolled.version.status).toBe("published");
  });

  it("技能可编辑基础信息，下线后拦截运行、重新上线后恢复", async () => {
    const slug = ctx.name("skill_meta");
    const created = await createSkill({
      slug,
      name: `待改技能 ${ctx.suffix}`,
      category: "copy",
      createdBy: adminId,
      content: { executorType: "atomic", outputSchema: { type: "object" } },
    });
    ctx.trackSkillId(created.skill.id);

    const updated = await updateSkillMeta(
      created.skill.id,
      { name: "改名后的技能", category: "运营", description: "新的技能描述" },
      adminId,
    );
    expect(updated).toMatchObject({
      slug,
      name: "改名后的技能",
      category: "运营",
      description: "新的技能描述",
    });
    const partial = await updateSkillMeta(created.skill.id, { description: "仅更新描述" }, adminId);
    expect(partial).toMatchObject({
      name: "改名后的技能",
      category: "运营",
      description: "仅更新描述",
    });
    await expect(updateSkillMeta(created.skill.id, { name: "   " }, adminId)).rejects.toThrow(
      "请填写技能名称",
    );
    await expect(offlineSkill(created.skill.id, adminId)).rejects.toMatchObject({
      code: "VERSION_STATE_INVALID",
      status: 409,
    });

    await publishSkillVersion(created.skill.id, 1, adminId);
    expect(await getActiveSkillVersion(created.skill.id)).not.toBeNull();

    const offline = await offlineSkill(created.skill.id, adminId);
    expect(offline.status).toBe("offline");
    expect(await getActiveSkillVersion(created.skill.id)).toBeNull();
    await expect(
      createSkillRun({ userId: 1, skillSlug: slug, inputs: {} }),
    ).rejects.toMatchObject({ code: "SKILL_NOT_PUBLISHED", status: 409 });

    const online = await onlineSkill(created.skill.id, adminId);
    expect(online.status).toBe("published");
    expect(await getActiveSkillVersion(created.skill.id)).not.toBeNull();
  });

  it("无引用且无运行记录的技能可删除，被场景版本引用时拒绝", async () => {
    const removable = await createSkill({
      slug: ctx.name("skill_del_ok"),
      name: `可删技能 ${ctx.suffix}`,
      createdBy: adminId,
      content: { executorType: "atomic" },
    });
    ctx.trackSkillId(removable.skill.id);
    const deleted = await deleteSkill(removable.skill.id, adminId);
    expect(deleted).toEqual({ id: removable.skill.id, slug: removable.skill.slug });
    expect(await getSkill(removable.skill.id)).toBeNull();
    expect(await listSkillVersions(removable.skill.id)).toEqual([]);

    const inUseSlug = ctx.name("skill_del_used");
    const inUse = await createSkill({
      slug: inUseSlug,
      name: `被引用技能 ${ctx.suffix}`,
      createdBy: adminId,
      content: { executorType: "atomic" },
    });
    ctx.trackSkillId(inUse.skill.id);
    const scenario = await createScenario({
      slug: ctx.name("skill_ref_scenario"),
      title: `引用技能场景 ${ctx.suffix}`,
      createdBy: adminId,
      content: {
        executionMode: "sequence",
        stepsConfig: [{ stepKey: "main", skillSlug: inUseSlug, skillVersion: 1, inputs: {} }],
      },
    });
    ctx.trackScenarioId(scenario.scenario.id);
    await expect(deleteSkill(inUse.skill.id, adminId)).rejects.toMatchObject({
      code: "SKILL_IN_USE",
      status: 409,
    });
    expect(await getSkill(inUse.skill.id)).not.toBeNull();
  });

  it("字典可编辑基础信息，下线后拦截快照、重新上线后恢复", async () => {
    const namespace = ctx.name("dict_meta_ns");
    const key = ctx.name("tone");
    const created = await createDictionary({
      namespace,
      key,
      label: "待改字典",
      createdBy: adminId,
      payload: { tone: "默认" },
    });
    ctx.trackDictionaryId(created.dictionary.id);

    const updated = await updateDictionaryMeta(
      created.dictionary.id,
      { label: "改名后的字典", description: "新的说明", sort: 15 },
      adminId,
    );
    expect(updated).toMatchObject({
      namespace,
      key,
      label: "改名后的字典",
      description: "新的说明",
      sort: 15,
    });
    const partial = await updateDictionaryMeta(
      created.dictionary.id,
      { description: "仅更新说明" },
      adminId,
    );
    expect(partial).toMatchObject({
      label: "改名后的字典",
      description: "仅更新说明",
      sort: 15,
    });
    await expect(
      updateDictionaryMeta(created.dictionary.id, { sort: "abc" }, adminId),
    ).rejects.toThrow("字典排序值错误");
    await expect(offlineDictionary(created.dictionary.id, adminId)).rejects.toMatchObject({
      code: "VERSION_STATE_INVALID",
      status: 409,
    });

    await publishDictionaryVersion(created.dictionary.id, 1, adminId);
    expect(await getActiveDictionary(namespace, key)).not.toBeNull();

    const offline = await offlineDictionary(created.dictionary.id, adminId);
    expect(offline.status).toBe("offline");
    expect(await getActiveDictionary(namespace, key)).toBeNull();
    await expect(snapshotDictionaries([{ namespace, key }])).rejects.toMatchObject({
      code: "DICTIONARY_NOT_PUBLISHED",
      status: 409,
    });

    const online = await onlineDictionary(created.dictionary.id, adminId);
    expect(online.status).toBe("published");
    expect(await getActiveDictionary(namespace, key)).not.toBeNull();
    const snapshot = await snapshotDictionaries([{ namespace, key }]);
    expect(snapshot[namespace]?.[key]).toMatchObject({ version: 1, payload: { tone: "默认" } });
  });

  it("无引用字典可删除，被技能提示词引用时拒绝", async () => {
    const namespace = ctx.name("dict_del_ns");
    const key = ctx.name("style");
    const removable = await createDictionary({
      namespace,
      key,
      label: "可删字典",
      createdBy: adminId,
      payload: { style: "简洁" },
    });
    ctx.trackDictionaryId(removable.dictionary.id);
    const deleted = await deleteDictionary(removable.dictionary.id, adminId);
    expect(deleted).toEqual({ id: removable.dictionary.id, namespace, key });
    expect(await getDictionaryById(removable.dictionary.id)).toBeNull();
    expect(await listDictionaryVersions(removable.dictionary.id)).toEqual([]);

    const usedNs = ctx.name("dict_used_ns");
    const usedKey = ctx.name("style");
    const inUse = await createDictionary({
      namespace: usedNs,
      key: usedKey,
      label: "被引用字典",
      createdBy: adminId,
      payload: { style: "正式" },
    });
    ctx.trackDictionaryId(inUse.dictionary.id);
    const skill = await createSkill({
      slug: ctx.name("dict_ref_skill"),
      name: `引用字典技能 ${ctx.suffix}`,
      createdBy: adminId,
      content: {
        executorType: "atomic",
        systemPrompt: "请严格使用字典里的语气",
        userPromptTemplate: `按 {{dict.${usedNs}[${usedKey}].style}} 写标题`,
      },
    });
    ctx.trackSkillId(skill.skill.id);
    await expect(deleteDictionary(inUse.dictionary.id, adminId)).rejects.toMatchObject({
      code: "DICTIONARY_IN_USE",
      status: 409,
    });
    expect(await getDictionaryById(inUse.dictionary.id)).not.toBeNull();
  });
});
