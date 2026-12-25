import { afterAll, describe, expect, it } from "vitest";

import { ensureEcomVisualScenario } from "@/server/scenarios/ecom";
import { getCatalogScenario, listCatalogScenarios } from "@/server/scenarios/catalog";
import { findLegacyScenario, legacyRedirectEnabled } from "@/server/scenarios/legacy";
import {
  createScenario,
  deleteScenario,
  getActiveScenarioBySlug,
  getScenarioById,
  listScenarioVersions,
  offlineScenario,
  onlineScenario,
  publishScenarioVersion,
  updateScenarioMeta,
} from "@/server/scenarios/store";
import { createScenarioRun } from "@/server/scenarios/run";

import { TestContext } from "./helpers";

const ctx = new TestContext();
const adminId = "zz_test_admin";

afterAll(async () => {
  await ctx.cleanup();
});

async function seedEcom() {
  const seed = await ensureEcomVisualScenario({ adminId, suffix: ctx.suffix });
  ctx.trackSkillId(seed.visionSkillId);
  ctx.trackSkillId(seed.copySkillId);
  ctx.trackSkillId(seed.plannerSkillId);
  ctx.trackScenarioId(seed.scenarioId);
  return seed;
}

async function createPublishedScenario(
  seed: Awaited<ReturnType<typeof seedEcom>>,
  label: string,
) {
  const created = await createScenario({
    slug: ctx.name(label),
    title: `场景 ${label}`,
    category: "ecom",
    createdBy: adminId,
    content: {
      executionMode: "sequence",
      stepsConfig: [
        {
          stepKey: "vision",
          skillSlug: seed.visionSkillSlug,
          skillVersion: seed.visionVersion,
          inputs: { imageUrl: "$input.imageUrl" },
        },
      ],
    },
  });
  ctx.trackScenarioId(created.scenario.id);
  await publishScenarioVersion(created.scenario.id, 1, adminId);
  return created.scenario;
}

describe("前台场景目录与旧路由映射", () => {
  it("已发布的电商场景会生成输入字段与步骤", async () => {
    const seed = await seedEcom();

    const items = await listCatalogScenarios();
    const item = items.find((row) => row.slug === seed.scenarioSlug);
    expect(item).toBeTruthy();
    expect(item?.title).toBe("电商主图视觉规划");
    expect(item?.inputFields.map((field) => field.name)).toEqual(["imageUrl", "productName"]);
    expect(item?.inputFields[0]).toMatchObject({ label: "商品图片", kind: "image", required: true });
    expect(item?.inputFields[1]).toMatchObject({ label: "商品名称", kind: "text" });
    expect(item?.steps).toEqual([
      { stepKey: "vision", skillSlug: seed.visionSkillSlug, label: "电商图片理解" },
      { stepKey: "copy", skillSlug: seed.copySkillSlug, label: "电商主图文案" },
    ]);

    const single = await getCatalogScenario(seed.scenarioSlug);
    expect(single?.slug).toBe(seed.scenarioSlug);
  });

  it("草稿与高会员门槛场景不下发前台", async () => {
    const seed = await seedEcom();

    const draft = await createScenario({
      slug: ctx.name("catalog_draft"),
      title: "草稿场景",
      createdBy: adminId,
      legacyPaths: [`/console/tools/${ctx.name("legacy_draft")}`],
      content: {
        executionMode: "sequence",
        stepsConfig: [
          {
            stepKey: "vision",
            skillSlug: seed.visionSkillSlug,
            skillVersion: seed.visionVersion,
            inputs: { imageUrl: "$input.imageUrl" },
          },
        ],
      },
    });
    ctx.trackScenarioId(draft.scenario.id);

    const before = await listCatalogScenarios();
    expect(before.some((row) => row.slug === draft.scenario.slug)).toBe(false);
    expect(await findLegacyScenario(`/console/tools/${ctx.name("legacy_draft")}`)).toBeNull();

    await publishScenarioVersion(draft.scenario.id, 1, adminId);
    const after = await listCatalogScenarios();
    expect(after.some((row) => row.slug === draft.scenario.slug)).toBe(true);

    const gated = await createScenario({
      slug: ctx.name("catalog_gated"),
      title: "会员场景",
      memberLevelMin: 2,
      createdBy: adminId,
      content: {
        executionMode: "sequence",
        stepsConfig: [
          {
            stepKey: "vision",
            skillSlug: seed.visionSkillSlug,
            skillVersion: seed.visionVersion,
            inputs: { imageUrl: "$input.imageUrl" },
          },
        ],
      },
    });
    ctx.trackScenarioId(gated.scenario.id);
    await publishScenarioVersion(gated.scenario.id, 1, adminId);
    const gatedList = await listCatalogScenarios();
    expect(gatedList.some((row) => row.slug === gated.scenario.slug)).toBe(false);
  });

  it("旧路径映射忽略查询串与结尾斜杠，默认跳转且可用开关回滚", async () => {
    const seed = await seedEcom();
    const legacyPath = `/console/tools/${ctx.name("legacy_map")}`;
    const created = await createScenario({
      slug: ctx.name("catalog_legacy"),
      title: "旧路径场景",
      createdBy: adminId,
      legacyPaths: [`${legacyPath}/`],
      content: {
        executionMode: "sequence",
        stepsConfig: [
          {
            stepKey: "vision",
            skillSlug: seed.visionSkillSlug,
            skillVersion: seed.visionVersion,
            inputs: { imageUrl: "$input.imageUrl" },
          },
        ],
      },
    });
    ctx.trackScenarioId(created.scenario.id);
    await publishScenarioVersion(created.scenario.id, 1, adminId);

    const match = await findLegacyScenario(`${legacyPath}?prompt=abc`);
    expect(match).toEqual({ scenarioSlug: created.scenario.slug, path: legacyPath });
    expect(await findLegacyScenario("/console/tools/not-exists")).toBeNull();
    const previous = process.env.SCENARIO_LEGACY_REDIRECT;
    try {
      delete process.env.SCENARIO_LEGACY_REDIRECT;
      expect(legacyRedirectEnabled()).toBe(true);
      process.env.SCENARIO_LEGACY_REDIRECT = "0";
      expect(legacyRedirectEnabled()).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.SCENARIO_LEGACY_REDIRECT;
      else process.env.SCENARIO_LEGACY_REDIRECT = previous;
    }
  });

  it("可编辑场景基础信息，发布态立即对目录与旧路径生效", async () => {
    const seed = await seedEcom();
    const scenario = await createPublishedScenario(seed, "meta");
    const legacyPath = `/console/tools/${ctx.name("meta_legacy")}`;

    const updated = await updateScenarioMeta(
      scenario.id,
      {
        title: "更新后的场景标题",
        subtitle: "更新后的副标题",
        category: "运营",
        memberLevelMin: -3,
        sort: 12,
        legacyPaths: [legacyPath],
      },
      adminId,
    );
    expect(updated).toMatchObject({
      slug: scenario.slug,
      title: "更新后的场景标题",
      subtitle: "更新后的副标题",
      category: "运营",
      memberLevelMin: 0,
      sort: 12,
      legacyPaths: [legacyPath],
    });

    const catalogItem = (await listCatalogScenarios()).find((row) => row.slug === scenario.slug);
    expect(catalogItem?.title).toBe("更新后的场景标题");
    expect(catalogItem?.category).toBe("运营");
    expect((await findLegacyScenario(legacyPath))?.scenarioSlug).toBe(scenario.slug);

    const partial = await updateScenarioMeta(scenario.id, { subtitle: "仅更新副标题" }, adminId);
    expect(partial.title).toBe("更新后的场景标题");
    expect(partial.legacyPaths).toEqual([legacyPath]);
    await expect(updateScenarioMeta(scenario.id, { title: "   " }, adminId)).rejects.toThrow(
      "请填写场景标题",
    );
  });

  it("下线后前台隐藏且阻止运行，重新上线后恢复", async () => {
    const seed = await seedEcom();
    const scenario = await createPublishedScenario(seed, "offline");
    const legacyPath = `/console/tools/${ctx.name("offline_legacy")}`;
    await updateScenarioMeta(scenario.id, { legacyPaths: [legacyPath] }, adminId);

    expect(await getCatalogScenario(scenario.slug)).not.toBeNull();
    expect(await findLegacyScenario(legacyPath)).not.toBeNull();

    const offline = await offlineScenario(scenario.id, adminId);
    expect(offline.status).toBe("offline");
    expect(await getCatalogScenario(scenario.slug)).toBeNull();
    expect((await listCatalogScenarios()).some((row) => row.slug === scenario.slug)).toBe(false);
    expect(await findLegacyScenario(legacyPath)).toBeNull();
    expect(await getActiveScenarioBySlug(scenario.slug)).toBeNull();
    await expect(
      createScenarioRun({
        userId: 1,
        scenarioSlug: scenario.slug,
        inputs: { imageUrl: "https://example.com/offline.png" },
      }),
    ).rejects.toMatchObject({ code: "SKILL_NOT_PUBLISHED", status: 409 });

    const online = await onlineScenario(scenario.id, adminId);
    expect(online.status).toBe("published");
    expect(await getCatalogScenario(scenario.slug)).not.toBeNull();
    expect((await findLegacyScenario(legacyPath))?.scenarioSlug).toBe(scenario.slug);
    expect(await getActiveScenarioBySlug(scenario.slug)).not.toBeNull();
  });

  it("无运行记录的场景可删除，有运行记录时拒绝并提示下线", async () => {
    const seed = await seedEcom();
    const removable = await createPublishedScenario(seed, "delete_ok");
    const deleted = await deleteScenario(removable.id, adminId);
    expect(deleted).toEqual({ id: removable.id, slug: removable.slug });
    expect(await getScenarioById(removable.id)).toBeNull();
    expect(await listScenarioVersions(removable.id)).toEqual([]);

    const inUse = await createPublishedScenario(seed, "delete_used");
    const user = await ctx.createUser("delete_used");
    await ctx.fundUser(user.id, 10);
    const createdRun = await createScenarioRun({
      userId: user.id,
      scenarioSlug: inUse.slug,
      inputs: { imageUrl: "https://example.com/used.png" },
    });
    ctx.trackRunId(createdRun.run.id);
    await expect(deleteScenario(inUse.id, adminId)).rejects.toMatchObject({
      code: "SCENARIO_IN_USE",
      status: 409,
    });
    expect(await getScenarioById(inUse.id)).not.toBeNull();
  });
});
