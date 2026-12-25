import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { analyzeProductRequirement } from "@/server/compose";
import { createReverseTask } from "@/server/creations";
import { db } from "@/server/db";
import { apiConfigs, modelCalls, reverseTasks, runs } from "@/server/db/schema";
import { buildEcomPlan } from "@/server/ecom-visual";

import { TestContext } from "./helpers";

const mockState = vi.hoisted(() => ({
  calls: {
    link: 0,
    asr: 0,
    vision: 0,
    copy: 0,
  },
}));

const reverseCopyData = {
  title: "测试脚本标题",
  summary: "测试脚本摘要",
  selling_points: ["卖点一", "卖点二"],
  sections: [{ heading: "开场", content: "三秒抓眼球" }],
  camera: "中景",
  style: "真实自然",
  prompt: "a test product prompt",
  negative_prompt: "低清晰度",
};

const productCopyData = {
  summary: "316 不锈钢保温杯",
  features: ["24 小时保温", "316 不锈钢内胆"],
  audience: "通勤白领",
  scenes: ["办公室", "通勤路上"],
  description: "316 不锈钢保温杯，主打通勤场景保温与便携。",
};

const ecomCopyData = {
  product_name: "智能保温杯",
  driving_force: "以通勤保温场景为主",
  style_lock: { composition: "商品居中，顶部留白", negative_constraints: "不要文字" },
  cards: [
    {
      role: "KV1",
      title: "商品识别",
      task: "商品主体识别",
      image_prompt:
        "Studio shot of a stainless steel tumbler on a warm beige background, soft light, clean composition",
      negative_prompt: "logo, extra cup, text",
    },
  ],
};

vi.mock("@/server/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/ai")>();
  return {
    ...actual,
    parseShareLink: vi.fn(async () => {
      mockState.calls.link += 1;
      return {
        type: "video",
        title: "测试视频",
        desc: "测试视频描述",
        author: "测试作者",
        cover: "",
        url: "https://mock.local/video.mp4",
        quality: "1080p",
        duration: 120,
        images: [],
      };
    }),
    transcribeAudioDetailed: vi.fn(async () => {
      mockState.calls.asr += 1;
      return {
        text: "这是转写文本",
        segments: [
          { start_sec: 0, end_sec: 30, text: "第一段" },
          { start_sec: 30, end_sec: 90, text: "第二段" },
        ],
        timestamped: true,
      };
    }),
    analyzeImageWithVision: vi.fn(
      async (
        _config: unknown,
        _url: string,
        onUsage?: (usage: { inputTokens: number; outputTokens: number }) => void,
      ) => {
        mockState.calls.vision += 1;
        onUsage?.({ inputTokens: 80, outputTokens: 20 });
        return { raw: "{}", data: { 主体: "保温杯", 卖点: "保温" } };
      },
    ),
    generateReverseCopy: vi.fn(
      async (
        _config: unknown,
        input: { operationLabel: string },
        onUsage?: (usage: { inputTokens: number; outputTokens: number }) => void,
      ) => {
        mockState.calls.copy += 1;
        onUsage?.({ inputTokens: 100, outputTokens: 50 });
        if (input.operationLabel.includes("电商视觉方案")) {
          return { raw: JSON.stringify(ecomCopyData), data: ecomCopyData };
        }
        if (input.operationLabel.includes("产品需求分析")) {
          return { raw: JSON.stringify(productCopyData), data: productCopyData };
        }
        return { raw: JSON.stringify(reverseCopyData), data: reverseCopyData };
      },
    ),
  };
});

const ctx = new TestContext();
const tempConfigIds: number[] = [];
const previousLegacy = process.env.SCENARIO_LEGACY_OPERATIONS;

async function createTempConfig(input: {
  label: string;
  scene: string;
  params: Record<string, unknown>;
  model?: string;
}): Promise<void> {
  const [row] = await db
    .insert(apiConfigs)
    .values({
      name: ctx.name(input.label),
      provider: ctx.name(`prov_${input.label}`),
      baseUrl: "https://mock.local",
      apiKey: "test-key",
      model: input.model ?? `mock-${input.label}-${ctx.suffix}`,
      status: 1,
      config: { scene: input.scene, priority: -9999, params: input.params },
    })
    .returning();
  if (!row) throw new Error("创建同步成本测试通道失败");
  tempConfigIds.push(row.id);
}

beforeAll(async () => {
  delete process.env.SCENARIO_LEGACY_OPERATIONS;
  process.env.PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL || "http://127.0.0.1:3000";
  await createTempConfig({
    label: "link_cost",
    scene: "link_parse",
    params: { cost_unit: "per_call", cost_price_cents: 5 },
  });
  await createTempConfig({
    label: "asr_cost",
    scene: "asr_transcribe",
    params: { cost_unit: "per_minute", cost_price_cents: 60 },
  });
  await createTempConfig({
    label: "vision_cost",
    scene: "vision_analyze",
    params: {
      cost_unit: "per_1k_tokens",
      input_price_per_1k_cents: 100,
      output_price_per_1k_cents: 200,
    },
  });
  await createTempConfig({
    label: "copy_cost",
    scene: "copy_generate",
    params: {
      cost_unit: "per_1k_tokens",
      input_price_per_1k_cents: 100,
      output_price_per_1k_cents: 200,
    },
  });
}, 60_000);

afterAll(async () => {
  if (tempConfigIds.length) {
    await db.delete(apiConfigs).where(inArray(apiConfigs.id, tempConfigIds));
  }
  if (previousLegacy === undefined) {
    delete process.env.SCENARIO_LEGACY_OPERATIONS;
  } else {
    process.env.SCENARIO_LEGACY_OPERATIONS = previousLegacy;
  }
  await ctx.cleanup();
}, 60_000);

describe("同步入口上游成本记录", () => {
  it("反推 URL 入口把链接解析与文案调用写入台账并累加 Run 成本", async () => {
    const user = await ctx.createUser("reverse_cost");
    const result = await createReverseTask(user.id, {
      operation: "video_script_reverse",
      platform: "douyin",
      mediaType: "video",
      sourceType: "url",
      sourceUrl: "https://mock.local/video.mp4",
    });
    expect(result.status).toBe("success");

    const [task] = await db
      .select()
      .from(reverseTasks)
      .where(eq(reverseTasks.id, result.task_id));
    expect(task?.status).toBe("success");

    const calls = await db
      .select()
      .from(modelCalls)
      .where(eq(modelCalls.userId, user.id))
      .orderBy(modelCalls.id);
    expect(calls).toHaveLength(2);
    expect(calls.map((call) => call.capability)).toEqual(["link.parse", "text.generate"]);
    expect(calls.map((call) => call.stepKey)).toEqual(["reverse", "reverse"]);
    expect(calls[0]).toMatchObject({ status: "succeeded", units: 1, unitLabel: "call" });
    expect(Number(calls[0]?.rawCost)).toBeCloseTo(0.05, 6);
    expect(calls[1]).toMatchObject({ status: "succeeded", units: 150, unitLabel: "token" });
    expect(Number(calls[1]?.rawCost)).toBeCloseTo(0.2, 6);

    const runId = calls[0]?.runId;
    expect(runId).toBeTruthy();
    expect(calls[1]?.runId).toBe(runId);
    const [run] = await db.select().from(runs).where(eq(runs.id, runId!));
    expect(run?.status).toBe("succeeded");
    expect(Number(run?.actualCost)).toBeCloseTo(0.25, 6);
  });

  it("反推音频入口按转写时长记录上游成本", async () => {
    const user = await ctx.createUser("asr_cost");
    const result = await createReverseTask(user.id, {
      operation: "audio_extract",
      mediaType: "audio",
      sourceType: "url",
      sourceUrl: "https://mock.local/audio.mp3",
    });
    expect(result.status).toBe("success");

    const calls = await db
      .select()
      .from(modelCalls)
      .where(eq(modelCalls.userId, user.id))
      .orderBy(modelCalls.id);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      capability: "asr.transcribe",
      stepKey: "reverse",
      status: "succeeded",
      units: 90,
      unitLabel: "second",
    });
    expect(Number(calls[0]?.rawCost)).toBeCloseTo(0.9, 6);

    const runId = calls[0]?.runId;
    expect(runId).toBeTruthy();
    const [run] = await db.select().from(runs).where(eq(runs.id, runId!));
    expect(Number(run?.actualCost)).toBeCloseTo(0.9, 6);
  });

  it("电商视觉方案同步入口记录视觉与文案上游成本", async () => {
    const user = await ctx.createUser("ecom_cost");
    const data = await buildEcomPlan(user.id, {
      platform: "douyin_shop",
      scope: "main",
      limit: 1,
      productName: "316 不锈钢保温杯",
      audience: "",
      sellingPoints: "",
      styleNote: "",
      requirement: "主图干净有质感",
      textMode: "blank",
      imageUrls: ["https://mock.local/product.jpg"],
    });
    expect(data.plan.mode).toBe("skill");

    const calls = await db
      .select()
      .from(modelCalls)
      .where(eq(modelCalls.userId, user.id))
      .orderBy(modelCalls.id);
    expect(calls).toHaveLength(2);
    expect(calls.map((call) => call.capability)).toEqual(["vision.analyze", "text.generate"]);
    expect(calls.map((call) => call.stepKey)).toEqual(["ecom_plan", "ecom_plan"]);
    expect(calls.map((call) => call.runId)).toEqual([null, null]);
    expect(calls.map((call) => call.unitLabel)).toEqual(["token", "token"]);
    expect(calls.map((call) => call.units)).toEqual([100, 150]);
    expect(Number(calls[0]?.rawCost)).toBeCloseTo(0.12, 6);
    expect(Number(calls[1]?.rawCost)).toBeCloseTo(0.2, 6);
  });

  it("商品信息分析同步入口记录视觉与文案上游成本", async () => {
    const user = await ctx.createUser("product_cost");
    const data = await analyzeProductRequirement(user.id, {
      text: "316 不锈钢保温杯 500ml 通勤",
      imageUrls: ["https://mock.local/product.jpg"],
    });
    expect(data.description).toContain("316 不锈钢保温杯");

    const calls = await db
      .select()
      .from(modelCalls)
      .where(eq(modelCalls.userId, user.id))
      .orderBy(modelCalls.id);
    expect(calls).toHaveLength(2);
    expect(calls.map((call) => call.capability)).toEqual(["vision.analyze", "text.generate"]);
    expect(calls.map((call) => call.stepKey)).toEqual([
      "product_analysis",
      "product_analysis",
    ]);
    expect(calls.map((call) => call.runId)).toEqual([null, null]);
    expect(calls.map((call) => call.units)).toEqual([100, 150]);
    expect(Number(calls[0]?.rawCost)).toBeCloseTo(0.12, 6);
    expect(Number(calls[1]?.rawCost)).toBeCloseTo(0.2, 6);
  });
});
