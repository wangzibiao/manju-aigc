import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";

import { createReverseTask } from "@/server/creations";
import { db } from "@/server/db";
import { reverseTasks, runSteps, runs } from "@/server/db/schema";
import { ensureLegacyCopyReverseScenario } from "@/server/scenarios/legacy-copy-reverse";
import { ensureLegacyVideoPromptScenario } from "@/server/scenarios/legacy-video-prompt";

import { TestContext } from "./helpers";

const mocks = vi.hoisted(() => ({
  copyData: {
    title: "秋冬大衣三秒抓眼球开场",
    summary: "通勤场景下的大衣卖点拆解",
    selling_points: ["显瘦版型", "抗皱面料", "百搭通勤"],
    sections: [
      { heading: "开场钩子", content: "镜头怼近面料，口播：三秒看懂这件大衣为什么显瘦。" },
      { heading: "产品露出", content: "全身镜前转身展示版型与长度。" },
      { heading: "行动号召", content: "口播：想要同款点左下角。" },
    ],
    camera: "中近景为主，手持跟拍，节奏卡点",
    rhythm: "快切，三秒一个信息点",
    storyboard_prompts: [
      "镜头1：中近景怼面料，手持轻微晃动",
      "镜头2：全身镜转身，展示版型",
    ],
    style: "都市通勤、自然光",
    risks: ["避免夸大保暖性能"],
    prompt: "a woman in a camel coat walking in city street, handheld camera",
    negative_prompt: "低清晰度，畸形手",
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

type Case = {
  operation: string;
  label: string;
  userLabel: string;
  guideKeyword: string;
  platform?: string;
  promptKeyword?: string;
  seedKind?: "copy" | "video_prompt";
};

const CASES: Case[] = [
  {
    operation: "video_script_reverse",
    label: "视频文案提取",
    userLabel: "cr_video",
    guideKeyword: "开场钩子",
  },
  {
    operation: "talking_video_reverse",
    label: "口播视频反推",
    userLabel: "cr_talk",
    guideKeyword: "口播节奏",
  },
  {
    operation: "dance_action_reverse",
    label: "舞蹈动作反推",
    userLabel: "cr_dance",
    guideKeyword: "动作节拍",
  },
  {
    operation: "drama_script_reverse",
    label: "短剧脚本反推",
    userLabel: "cr_drama",
    guideKeyword: "人物关系",
  },
  {
    operation: "commerce_video_reverse",
    label: "带货视频反推",
    userLabel: "cr_commerce",
    guideKeyword: "产品卖点",
  },
  {
    operation: "commerce_script",
    label: "带货脚本生成",
    userLabel: "cr_commerce_script",
    guideKeyword: "带货脚本",
    platform: "小红书种草",
    promptKeyword: "第一人称真实体验",
  },
  {
    operation: "rewrite",
    label: "文案改写",
    userLabel: "cr_rewrite",
    guideKeyword: "3 个不同风格",
  },
  {
    operation: "video_prompt",
    label: "视频提示词反推",
    userLabel: "cr_video_prompt",
    guideKeyword: "镜头语言",
    promptKeyword: "storyboard_prompts",
    seedKind: "video_prompt",
  },
];

describe("通用反推 operation 场景迁移", () => {
  it.each(CASES)(
    "$operation 灰度开启时与旧实现返回一致",
    async (item) => {
      const seed =
        item.seedKind === "video_prompt"
          ? await ensureLegacyVideoPromptScenario({ adminId })
          : await ensureLegacyCopyReverseScenario({ adminId });
      ctx.trackSkillId(seed.copySkillId);
      ctx.trackScenarioId(seed.scenarioId);

      const user = await ctx.createUser(item.userLabel);
      await ctx.fundUser(user.id, 10);
      userIds.push(user.id);
      const input = {
        operation: item.operation,
        sourceType: "url",
        mediaType: "video",
        platform: item.platform,
        sourceUrl: "https://example.com/video/456",
        userContent: "强调通勤场景",
      };

      delete process.env.SCENARIO_LEGACY_OPERATIONS;
      const legacy = await createReverseTask(user.id, {
        ...input,
        platform: item.platform,
      });

      process.env.SCENARIO_LEGACY_OPERATIONS = item.operation;
      const viaScenario = await createReverseTask(user.id, {
        ...input,
        platform: item.platform,
      });

      expect(viaScenario.prompt).toBe(legacy.prompt);
      expect(viaScenario.negative_prompt).toBe(legacy.negative_prompt);
      expect(viaScenario.analysis).toEqual(legacy.analysis);
      expect(viaScenario.status).toBe("success");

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
      expect(copyStep?.status).toBe("succeeded");
      expect(copyStep?.promptSnapshot).toContain(item.label);
      expect(copyStep?.promptSnapshot).toContain(item.guideKeyword);
      expect(copyStep?.promptSnapshot).toContain("素材解析");
      expect(copyStep?.promptSnapshot).toContain("通勤场景");
      if (item.platform) {
        expect(copyStep?.promptSnapshot).toContain(item.platform);
      }
      if (item.promptKeyword) {
        expect(copyStep?.promptSnapshot).toContain(item.promptKeyword);
      }
    },
    120_000,
  );

  it("灰度关闭时走旧实现，并补建兼容 Run 供旧记录反查", async () => {
    const user = await ctx.createUser("cr_off");
    userIds.push(user.id);
    delete process.env.SCENARIO_LEGACY_OPERATIONS;

    const result = await createReverseTask(user.id, {
      operation: "drama_script_reverse",
      sourceType: "url",
      mediaType: "video",
      sourceUrl: "https://example.com/video/789",
    });

    expect(result.status).toBe("success");
    const runRows = await db.select().from(runs).where(eq(runs.userId, user.id));
    expect(runRows).toHaveLength(1);
    const run = runRows[0]!;
    ctx.trackRunId(run.id);
    expect(run.kind).toBe("tool");
    expect(run.status).toBe("succeeded");
    expect((run.manifestSnapshot as { legacy?: { kind?: string; id?: number } }).legacy).toEqual({
      kind: "reverse_task",
      id: result.task_id,
    });
  }, 90_000);
});
