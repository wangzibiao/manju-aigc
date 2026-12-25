import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";

import { db } from "@/server/db";
import { reverseTasks, runSteps, runs } from "@/server/db/schema";
import { createReverseTask, toReverseTask } from "@/server/creations";
import { ensureLegacyImagePromptScenario } from "@/server/scenarios/legacy-image-prompt";

import { TestContext } from "./helpers";

const mocks = vi.hoisted(() => ({
  visionData: {
    主体: "白色连帽卫衣",
    场景: "纯色摄影棚背景",
    构图: "居中",
    风格: "商业摄影",
    可复用提示词: "white hoodie, studio lighting",
  },
  copyData: {
    theme: "白色连帽卫衣",
    subject: "商品平铺",
    composition: "居中构图",
    style: "商业摄影",
    lighting: "柔和顶光",
    similar_prompts: ["white hoodie studio lighting", "白色卫衣 棚拍"],
    negative_prompt: "低清晰度",
  },
  analyzeImageWithVision: vi.fn(),
  generateReverseCopy: vi.fn(),
}));

vi.mock("@/server/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/ai")>();
  mocks.analyzeImageWithVision.mockImplementation(async () => ({
    raw: JSON.stringify(mocks.visionData),
    data: mocks.visionData,
  }));
  mocks.generateReverseCopy.mockImplementation(async () => ({
    raw: JSON.stringify(mocks.copyData),
    data: mocks.copyData,
  }));
  return {
    ...actual,
    analyzeImageWithVision: mocks.analyzeImageWithVision,
    generateReverseCopy: mocks.generateReverseCopy,
    optionalScene: async (
      scene: string,
      run: (config: Record<string, unknown>) => Promise<unknown>,
    ) => {
      if (scene === "link_parse" || scene === "asr_transcribe") return null;
      return run({
        name: "测试文案模型",
        model: "stub-model",
        endpoint: "https://stub.local/v1",
        apiKey: "",
      });
    },
    chatCompletion: async (
      _config: unknown,
      messages: Array<{ role: string; content: unknown }>,
    ) => {
      const isVision = messages.some(
        (message) =>
          Array.isArray(message.content) ||
          (typeof message.content === "string" && message.content.includes("视觉理解")),
      );
      return JSON.stringify(isVision ? mocks.visionData : mocks.copyData);
    },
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

describe("image_prompt 旧 operation 场景迁移", () => {
  it("灰度开启时场景执行与旧实现返回一致，并落 Run/Step", async () => {
    const seed = await ensureLegacyImagePromptScenario({ adminId });
    ctx.trackSkillId(seed.visionSkillId);
    ctx.trackSkillId(seed.copySkillId);
    ctx.trackScenarioId(seed.scenarioId);

    const user = await ctx.createUser("legacy_image_prompt");
    await ctx.fundUser(user.id, 20);
    userIds.push(user.id);
    const input = {
      operation: "image_prompt",
      sourceType: "url",
      mediaType: "image",
      sourceUrl: "https://cdn.test/product.png",
      userContent: "突出连帽和面料质感",
    };

    delete process.env.SCENARIO_LEGACY_OPERATIONS;
    const legacy = await createReverseTask(user.id, input);

    process.env.SCENARIO_LEGACY_OPERATIONS = "image_prompt";
    const viaScenario = await createReverseTask(user.id, input);

    expect(viaScenario.prompt).toBe(legacy.prompt);
    expect(viaScenario.negative_prompt).toBe(legacy.negative_prompt);
    expect(viaScenario.analysis).toEqual(legacy.analysis);
    expect(viaScenario.status).toBe("success");
    const analysis = viaScenario.analysis as Record<string, unknown>;
    expect(String(analysis.图片解析)).toContain("白色连帽卫衣");

    const copyArgs = mocks.generateReverseCopy.mock.calls[0]?.[1] as
      | { schema?: string; guide?: string }
      | undefined;
    expect(copyArgs?.schema).toContain("similar_prompts");
    expect(copyArgs?.guide).toContain("相似图片提示词");

    const runRows = await db.select().from(runs).where(eq(runs.userId, user.id));
    for (const row of runRows) ctx.trackRunId(row.id);
    // 旧链路补建兼容 Run，场景链路另有自己的 Run。
    expect(runRows).toHaveLength(2);
    expect(runRows.some((row) => row.kind === "tool")).toBe(true);
    const run = runRows.find((row) => row.kind === "scenario")!;
    expect(run.kind).toBe("scenario");
    expect(run.status).toBe("succeeded");

    const steps = await db
      .select()
      .from(runSteps)
      .where(eq(runSteps.runId, run.id));
    const visionStep = steps.find((step) => step.stepKey === "vision");
    const copyStep = steps.find((step) => step.stepKey === "copy");
    expect(visionStep?.status).toBe("succeeded");
    expect(visionStep?.promptSnapshot).toContain("视觉理解");
    expect(copyStep?.promptSnapshot).toContain("similar_prompts");
    expect(copyStep?.promptSnapshot).toContain("白色连帽卫衣");
  }, 120_000);

  it("灰度关闭时走旧实现，并补建兼容 Run 供旧记录反查", async () => {
    const user = await ctx.createUser("legacy_image_prompt_off");
    userIds.push(user.id);
    delete process.env.SCENARIO_LEGACY_OPERATIONS;

    const result = await createReverseTask(user.id, {
      operation: "image_prompt",
      sourceType: "url",
      mediaType: "image",
      sourceUrl: "https://cdn.test/off.png",
    });

    expect(result.status).toBe("success");
    const runRows = await db.select().from(runs).where(eq(runs.userId, user.id));
    expect(runRows).toHaveLength(1);
    ctx.trackRunId(runRows[0]!.id);
    expect(runRows[0]!.kind).toBe("tool");
    const tasks = await db
      .select()
      .from(reverseTasks)
      .where(eq(reverseTasks.userId, user.id));
    expect(tasks).toHaveLength(1);
    expect(toReverseTask(tasks[0]!).operation).toBe("image_prompt");
  }, 90_000);
});
