import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";

import { createReverseTask } from "@/server/creations";
import { db } from "@/server/db";
import { reverseTasks, runSteps, runs } from "@/server/db/schema";
import { ensureLegacySeedingArticleScenario } from "@/server/scenarios/legacy-seeding-article";

import { TestContext } from "./helpers";

const mocks = vi.hoisted(() => ({
  copyData: {
    title: "换季通勤外套实测",
    summary: "一件外套解决早晚温差",
    sections: [
      { heading: "为什么选它", content: "早晚温差大，这件外套刚好挡风又不闷。" },
      { heading: "上身感受", content: "面料抗皱，通勤一整天也不塌。" },
    ],
    selling_points: ["抗皱", "显瘦", "轻量"],
    hashtags: ["通勤穿搭", "换季外套"],
    style: "自然光生活感",
    prompt: "a woman wearing a beige trench coat, natural light",
    negative_prompt: "低清晰度",
  },
  generateReverseCopy: vi.fn(),
}));

vi.mock("@/server/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/ai")>();
  mocks.generateReverseCopy.mockImplementation(async () => ({
    raw: JSON.stringify(mocks.copyData),
    data: mocks.copyData,
  }));
  return {
    ...actual,
    generateReverseCopy: mocks.generateReverseCopy,
    optionalScene: async (
      scene: string,
      run: (config: Record<string, unknown>) => Promise<unknown>,
    ) => {
      if (scene !== "copy_generate") return null;
      return run({
        name: "测试文案模型",
        model: "stub-model",
        endpoint: "https://stub.local/v1",
        apiKey: "",
      });
    },
    chatCompletion: async () => JSON.stringify(mocks.copyData),
  };
});

const ctx = new TestContext();
const adminId = "zz_test_admin";
const userIds: number[] = [];
const previousFlag = process.env.SCENARIO_LEGACY_OPERATIONS;

afterAll(async () => {
  if (userIds.length) {
    await db.delete(reverseTasks).where(inArray(reverseTasks.userId, userIds));
  }
  if (previousFlag === undefined) {
    delete process.env.SCENARIO_LEGACY_OPERATIONS;
  } else {
    process.env.SCENARIO_LEGACY_OPERATIONS = previousFlag;
  }
  await ctx.cleanup();
});

describe("seeding_article 旧 operation 场景迁移", () => {
  it("灰度开启时场景执行与旧实现返回一致，并保留文章参数", async () => {
    const seed = await ensureLegacySeedingArticleScenario({ adminId });
    ctx.trackSkillId(seed.copySkillId);
    ctx.trackScenarioId(seed.scenarioId);
    const again = await ensureLegacySeedingArticleScenario({ adminId });
    expect(again.scenarioId).toBe(seed.scenarioId);

    const user = await ctx.createUser("legacy_seeding_article");
    await ctx.fundUser(user.id, 10);
    userIds.push(user.id);
    const input = {
      operation: "seeding_article",
      sourceType: "url",
      mediaType: "text",
      sourceUrl: "https://example.com/post/123",
      userContent: "以通勤场景为主，强调抗皱和显瘦",
      settings: {
        article_type: "review",
        article_platform: "xiaohongshu",
        article_length: "long",
      },
    };

    delete process.env.SCENARIO_LEGACY_OPERATIONS;
    const legacy = await createReverseTask(user.id, input);

    process.env.SCENARIO_LEGACY_OPERATIONS = "seeding_article";
    const viaScenario = await createReverseTask(user.id, input);

    expect(viaScenario.prompt).toBe(legacy.prompt);
    expect(viaScenario.negative_prompt).toBe(legacy.negative_prompt);
    expect(viaScenario.analysis).toEqual(legacy.analysis);
    expect(viaScenario.status).toBe("success");

    const copyArgs = mocks.generateReverseCopy.mock.calls[0]?.[1] as
      | { guide?: string; schema?: string }
      | undefined;
    expect(copyArgs?.guide).toContain("测评体验");
    expect(copyArgs?.guide).toContain("小红书长文");

    const runRows = await db.select().from(runs).where(eq(runs.userId, user.id));
    for (const row of runRows) ctx.trackRunId(row.id);
    // 旧链路补建兼容 Run，场景链路另有自己的 Run。
    expect(runRows).toHaveLength(2);
    expect(runRows.some((row) => row.kind === "tool")).toBe(true);
    const run = runRows.find((row) => row.kind === "scenario")!;
    expect(run.kind).toBe("scenario");
    expect(run.status).toBe("succeeded");

    const steps = await db.select().from(runSteps).where(eq(runSteps.runId, run.id));
    const copyStep = steps.find((step) => step.stepKey === "copy");
    expect(copyStep?.promptSnapshot).toContain("测评体验");
    expect(copyStep?.promptSnapshot).toContain("小红书长文");
    expect(copyStep?.promptSnapshot).toContain("文章类型");
    expect(copyStep?.promptSnapshot).toContain("sections");
    expect(copyStep?.promptSnapshot).toContain("通勤场景");
  }, 120_000);

  it("灰度关闭时走旧实现，并补建兼容 Run 供旧记录反查", async () => {
    const user = await ctx.createUser("seeding_off");
    userIds.push(user.id);
    delete process.env.SCENARIO_LEGACY_OPERATIONS;

    const result = await createReverseTask(user.id, {
      operation: "seeding_article",
      sourceType: "text",
      mediaType: "text",
      userContent: "写一篇开箱体验",
      settings: { article_type: "unboxing", article_platform: "wechat" },
    });

    expect(result.status).toBe("success");
    const runRows = await db.select().from(runs).where(eq(runs.userId, user.id));
    expect(runRows).toHaveLength(1);
    ctx.trackRunId(runRows[0]!.id);
    expect(runRows[0]!.kind).toBe("tool");
  }, 90_000);
});
