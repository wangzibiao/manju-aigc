import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";

import { adaptComicProject } from "@/server/comics";
import { db } from "@/server/db";
import {
  comicCategories,
  comicCases,
  comicProjects,
  runs,
  runSteps,
} from "@/server/db/schema";
import { ensureComicAdaptScenario } from "@/server/scenarios/comic-adapt";

import { TestContext } from "./helpers";

const REAL_SCRIPT = {
  title: "加班女友的逆袭",
  summary: "女主靠便携咖啡机在办公室逆袭",
  selling_points: ["30 秒出咖啡", "可拆洗胶囊", "办公室静音"],
  opening: "深夜加班，女主被同事嘲笑只能喝速溶。",
  middle: "女主拿出便携咖啡机，30 秒冲出一杯现磨。",
  ending: "同事排队借用，女主顺势给出购买链接。",
  scenes: [
    {
      index: 1,
      visual: "深夜办公室，女主疲惫地放下速溶杯",
      narration: "又是速溶的一天，她受够了",
      product_beat: "镜头扫过桌角的便携咖啡机包装",
    },
  ],
  video_prompt: "竖屏 9:16 短剧，办公室夜景，写实风格，女主用便携咖啡机逆袭",
};

vi.mock("@/server/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/ai")>();
  return {
    ...actual,
    optionalScene: async (
      scene: string,
      run: (config: Record<string, unknown>) => Promise<unknown>,
    ) => {
      if (scene !== "copy_generate") return null;
      return run({
        name: "测试文案模型",
        model: "stub-copy",
        endpoint: "https://stub.local/v1",
        apiKey: "",
      });
    },
    chatCompletion: async () => JSON.stringify(REAL_SCRIPT),
  };
});

const ctx = new TestContext();
const adminId = "zz_test_admin";
const previousFlag = process.env.SCENARIO_LEGACY_OPERATIONS;
const comicIds: number[] = [];
const categoryIds: number[] = [];

async function createComicProject(label: string) {
  const [category] = await db
    .insert(comicCategories)
    .values({ name: ctx.name(`cat_${label}`) })
    .returning();
  if (!category) throw new Error("创建漫剧分类失败");
  categoryIds.push(category.id);
  const [project] = await db
    .insert(comicProjects)
    .values({
      categoryId: category.id,
      title: "加班女友",
      baseScript: "女主长期加班，被同事嘲笑生活粗糙，最终逆袭。",
    })
    .returning();
  if (!project) throw new Error("创建漫剧项目失败");
  comicIds.push(project.id);
  return project;
}

afterAll(async () => {
  if (comicIds.length) {
    await db.delete(comicCases).where(inArray(comicCases.projectId, comicIds));
    await db.delete(comicProjects).where(inArray(comicProjects.id, comicIds));
  }
  if (categoryIds.length) {
    await db.delete(comicCategories).where(inArray(comicCategories.id, categoryIds));
  }
  if (previousFlag === undefined) {
    delete process.env.SCENARIO_LEGACY_OPERATIONS;
  } else {
    process.env.SCENARIO_LEGACY_OPERATIONS = previousFlag;
  }
  await ctx.cleanup();
});

describe("漫剧文案 Skill 真实改编", () => {
  it("灰度开启且场景已发布时经 Run 执行真实改编", async () => {
    const seed = await ensureComicAdaptScenario({ adminId });
    ctx.trackSkillId(seed.scriptSkillId);
    ctx.trackScenarioId(seed.scenarioId);
    const again = await ensureComicAdaptScenario({ adminId });
    expect(again.scenarioId).toBe(seed.scenarioId);

    const user = await ctx.createUser("comic_on");
    await ctx.fundUser(user.id, 10);
    const project = await createComicProject("on");
    process.env.SCENARIO_LEGACY_OPERATIONS = "comic";

    const result = await adaptComicProject({
      userId: user.id,
      projectId: project.id,
      productInfo: "便携咖啡机，30 秒现磨，办公室静音",
      fileName: "product.png",
      fileUrl: "https://cdn.test/product.png",
    });

    expect(result.provider).toBe("skill");
    expect(result.prompt).toBe(REAL_SCRIPT.video_prompt);
    expect(result.adapted_story.开头).toBe(REAL_SCRIPT.opening);
    expect(result.adapted_story.中段).toBe(REAL_SCRIPT.middle);
    expect(result.adapted_story.scenes).toHaveLength(1);
    expect(result.product_profile.卖点).toBe(REAL_SCRIPT.selling_points.join("；"));
    expect(result.validation.passed).toBe(true);
    expect(result.run_id).toBeTruthy();
    expect(result.adapt_cost).toBe(10);

    const runId = result.run_id!;
    ctx.trackRunId(runId);
    const [run] = await db.select().from(runs).where(eq(runs.id, runId));
    expect(run?.kind).toBe("scenario");
    expect(run?.status).toBe("succeeded");
    const inputs = (run?.inputs ?? {}) as Record<string, unknown>;
    expect(inputs.templateTitle).toBe(project.title);
    expect(inputs.baseScript).toBe(project.baseScript);
    expect(inputs.productInfo).toBe("便携咖啡机，30 秒现磨，办公室静音");

    const steps = await db.select().from(runSteps).where(eq(runSteps.runId, runId));
    const adaptStep = steps.find((step) => step.stepKey === "adapt");
    expect(adaptStep?.status).toBe("succeeded");
    expect((adaptStep?.outputSnapshot as { title?: string }).title).toBe(REAL_SCRIPT.title);
    expect(adaptStep?.promptSnapshot).toContain("加班女友");
    expect(adaptStep?.promptSnapshot).toContain("便携咖啡机");
  }, 120_000);

  it("灰度关闭时保持旧占位结果且不创建 Run", async () => {
    const user = await ctx.createUser("comic_off");
    const project = await createComicProject("off");
    delete process.env.SCENARIO_LEGACY_OPERATIONS;

    const result = await adaptComicProject({
      userId: user.id,
      projectId: project.id,
      productInfo: "便携咖啡机",
    });

    expect(result.provider).toBe("local");
    expect(result.prompt).toContain("本地占位");
    expect(result.adapted_story.开头).toBe("冲突引入，抛出痛点");
    const runRows = await db.select().from(runs).where(eq(runs.userId, user.id));
    expect(runRows).toHaveLength(0);
  }, 90_000);
});
