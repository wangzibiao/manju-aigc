import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { pointLogs } from "@/server/db/schema";
import { methodPricingFromRow, type MethodPricing } from "@/server/method-pricing";
import { adjustUserPoints, findUserById } from "@/server/user-store";
import {
  chargeWorkflowNode,
  estimateWorkflowPoints,
  loadBillingPricing,
  workflowNodePoints,
  workflowNodeUsage,
} from "@/server/workflow-billing";

import { TestContext } from "./helpers";

const ctx = new TestContext();
const PEAK_AT = new Date("2026-12-23T02:00:00Z"); // 周三 10:00 北京时间，峰时
const OFF_PEAK_AT = new Date("2026-12-23T04:00:00Z"); // 周三 12:00，午间闲时
const PEAK_USAGE = {
  inputTokens: 2000,
  outputTokens: 500,
  cacheHitTokens: 0,
  cacheMissTokens: 0,
  calls: 1,
};

function pricingMap(entries: MethodPricing[]): Map<string, MethodPricing> {
  return new Map(entries.map((entry) => [entry.key, entry]));
}

const imagePricing = methodPricingFromRow({
  key: "image_generate",
  billingMode: "per_call",
  point: 8,
  unit: "次",
  priceTiers: { "1080P": 10, "2K": 12, "4K": 20 },
  priceRules: {},
  dynamicRules: {},
});

const videoPricing = methodPricingFromRow({
  key: "video_generate",
  billingMode: "per_call",
  point: 60,
  unit: "次",
  priceTiers: { "480P": 40, "720P": 70, "1080P": 120 },
  priceRules: {},
  dynamicRules: {},
});

const unitPricings = pricingMap([imagePricing, videoPricing]);

afterAll(async () => {
  await ctx.cleanup();
}, 60_000);

describe("画布节点计费按方法定价口径", () => {
  it("图片节点按分辨率档位取扣点，档位名与同档位 WxH 均可归一化", () => {
    expect(workflowNodePoints("image_generate", new Map(), {}, unitPricings)).toBe(12);
    expect(workflowNodePoints("image_generate", new Map(), { resolution: "2k" }, unitPricings)).toBe(
      12,
    );
    expect(workflowNodePoints("image_generate", new Map(), { resolution: "4K" }, unitPricings)).toBe(
      20,
    );
    expect(
      workflowNodePoints("image_generate", new Map(), { resolution: "1242x1656" }, unitPricings),
    ).toBe(10);
    expect(
      workflowNodePoints(
        "image_generate",
        new Map(),
        { resolution: "2k", count: 4 },
        unitPricings,
      ),
    ).toBe(12);
  });

  it("视频节点未选服务商不扣点，选了服务商按分辨率档位计算", () => {
    expect(workflowNodePoints("video_generate", new Map(), {}, unitPricings)).toBe(0);
    expect(
      workflowNodePoints("video_generate", new Map(), { provider: "aliyun_pixverse" }, unitPricings),
    ).toBe(70);
    expect(
      workflowNodePoints(
        "video_generate",
        new Map(),
        { provider: "aliyun_pixverse", resolution: "1080P" },
        unitPricings,
      ),
    ).toBe(120);
    expect(
      workflowNodePoints(
        "video_generate",
        new Map(),
        { provider: "aliyun_pixverse", resolution: "480p" },
        unitPricings,
      ),
    ).toBe(40);
  });

  it("运行估算与节点计点同源：图片 2K + 视频 1080P 合计 132 点，本地节点计 0 点", () => {
    const nodes = [
      { id: 1, type: "image_generate", meta: { resolution: "2k" } },
      { id: 2, type: "video_generate", meta: { provider: "aliyun_pixverse", resolution: "1080P" } },
      { id: 3, type: "image_crop", meta: {} },
      { id: 4, type: "video_generate", meta: {} },
    ];
    expect(estimateWorkflowPoints(nodes, [], new Map(), undefined, unitPricings)).toBe(132);
    expect(workflowNodePoints("image_crop", new Map(), {}, unitPricings)).toBe(0);
  });

  it("构造节点用量时限制张数/时长范围并保留 Token 汇总", () => {
    expect(workflowNodeUsage("image_generate", { count: 9 })).toEqual({
      resolution: "2k",
      images: 4,
      units: 4,
      unitLabel: "image",
    });
    expect(workflowNodeUsage("video_generate", { duration: 90 })).toEqual({
      resolution: "720p",
      seconds: 30,
      units: 30,
      unitLabel: "second",
    });
    expect(workflowNodeUsage("llm_text", {}, PEAK_USAGE)).toEqual({
      inputTokens: 2000,
      outputTokens: 500,
      cacheHitTokens: 0,
      cacheMissTokens: 0,
      units: 1,
      unitLabel: "call",
    });
    expect(workflowNodeUsage("llm_text")).toEqual({ units: 1, unitLabel: "call" });
  });
});

describe("画布节点消费库内动态倍率、档位与 Token 规则", () => {
  let userId = 0;

  beforeAll(async () => {
    const user = await ctx.createUser("workflow_pricing");
    userId = user.id;
    await adjustUserPoints({
      userId,
      points: 200,
      scene: "test_topup",
      remark: "画布定价测试预置点数",
    });
  }, 60_000);

  it("读取启用接口方法的完整售价与动态规则", async () => {
    const pricings = await loadBillingPricing();

    const image = pricings.get("image_generate");
    expect(image).toMatchObject({
      mode: "per_call",
      point: 8,
      priceTiers: { "1080P": 10, "2K": 12, "4K": 20 },
    });

    const video = pricings.get("video_generate");
    expect(video).toMatchObject({
      mode: "per_call",
      point: 60,
      priceTiers: { "480P": 40, "720P": 70, "1080P": 120 },
    });

    const copy = pricings.get("copy_generate");
    expect(copy).toMatchObject({
      mode: "per_1m_tokens",
      point: 10,
      priceRules: { inputPoint: 2000, outputPoint: 8000 },
    });
    expect(copy?.dynamicRules.cacheHitMultiplier).toBe(0.1);
    expect(copy?.dynamicRules.peakMultiplier).toBe(2);
    expect(copy?.dynamicRules.peakRules.weekdays).toEqual([1, 2, 3, 4, 5]);
    expect(
      copy?.dynamicRules.peakRules.windows.map((item) => `${item.start}-${item.end}`),
    ).toEqual(["09:00-12:00", "14:00-18:00"]);

    const vision = pricings.get("vision_analyze");
    expect(vision).toMatchObject({
      mode: "per_1m_tokens",
      point: 10,
      priceRules: { inputPoint: 1000, outputPoint: 3000 },
    });
    expect(vision?.dynamicRules.cacheHitMultiplier).toBe(0.15);
    expect(vision?.dynamicRules.peakMultiplier).toBe(1);
  }, 60_000);

  it("文本节点按 Token 计费，峰时 ×2、闲时原价，并写入节点流水", async () => {
    const pricings = await loadBillingPricing();
    const points = new Map<string, number>();

    const peakAmount = await chargeWorkflowNode({
      userId,
      projectId: 88,
      nodeId: 1,
      nodeType: "llm_text",
      nodeTitle: "文本节点",
      points,
      pricings,
      usage: PEAK_USAGE,
      at: PEAK_AT,
    });
    expect(peakAmount).toBe(16);
    expect((await findUserById(userId))?.points).toBe(184);

    const offPeakAmount = await chargeWorkflowNode({
      userId,
      projectId: 88,
      nodeId: 2,
      nodeType: "llm_text",
      nodeTitle: "文本节点",
      points,
      pricings,
      usage: PEAK_USAGE,
      at: OFF_PEAK_AT,
    });
    expect(offPeakAmount).toBe(8);
    expect((await findUserById(userId))?.points).toBe(176);

    const logs = await db
      .select()
      .from(pointLogs)
      .where(eq(pointLogs.userId, userId))
      .orderBy(asc(pointLogs.id));
    const textLogs = logs.filter((log) => log.scene === "workflow:llm_text");
    expect(textLogs).toHaveLength(2);
    expect(textLogs[0]).toMatchObject({
      points: -16,
      balance: 184,
      refType: "workflow_node",
      refId: "88:1",
      remark: "工作流「文本节点」消耗（峰时 ×2）",
    });
    expect(textLogs[1]).toMatchObject({
      points: -8,
      balance: 176,
      refType: "workflow_node",
      refId: "88:2",
      remark: "工作流「文本节点」消耗",
    });
  }, 60_000);

  it("图片/视频节点按档位扣点，视觉节点按 Token 与缓存倍率扣点", async () => {
    const pricings = await loadBillingPricing();
    const points = new Map<string, number>();

    const imageAmount = await chargeWorkflowNode({
      userId,
      projectId: 88,
      nodeId: 3,
      nodeType: "image_generate",
      nodeTitle: "生图节点",
      points,
      pricings,
      meta: { resolution: "2k" },
      at: OFF_PEAK_AT,
    });
    expect(imageAmount).toBe(12);
    expect((await findUserById(userId))?.points).toBe(164);

    const videoAmount = await chargeWorkflowNode({
      userId,
      projectId: 88,
      nodeId: 4,
      nodeType: "video_generate",
      nodeTitle: "视频节点",
      points,
      pricings,
      meta: { provider: "aliyun_pixverse", resolution: "1080P", duration: 5 },
      at: OFF_PEAK_AT,
    });
    expect(videoAmount).toBe(120);
    expect((await findUserById(userId))?.points).toBe(44);

    const localVideoAmount = await chargeWorkflowNode({
      userId,
      projectId: 88,
      nodeId: 5,
      nodeType: "video_generate",
      nodeTitle: "本地视频节点",
      points,
      pricings,
      meta: {},
      at: OFF_PEAK_AT,
    });
    expect(localVideoAmount).toBe(0);
    expect((await findUserById(userId))?.points).toBe(44);

    const visionAmount = await chargeWorkflowNode({
      userId,
      projectId: 88,
      nodeId: 6,
      nodeType: "image_understand",
      nodeTitle: "图片理解",
      points,
      pricings,
      usage: {
        inputTokens: 1000,
        outputTokens: 0,
        cacheHitTokens: 800,
        cacheMissTokens: 200,
        calls: 1,
      },
      at: OFF_PEAK_AT,
    });
    expect(visionAmount).toBe(1);
    expect((await findUserById(userId))?.points).toBe(43);

    const logs = await db
      .select()
      .from(pointLogs)
      .where(eq(pointLogs.userId, userId))
      .orderBy(asc(pointLogs.id));
    const workflowLogs = logs.filter((log) => log.scene.startsWith("workflow:"));
    const imageLog = workflowLogs.find((log) => log.scene === "workflow:image_generate");
    expect(imageLog).toMatchObject({
      points: -12,
      balance: 164,
      refType: "workflow_node",
      refId: "88:3",
      remark: "工作流「生图节点」消耗",
    });
    const videoLog = workflowLogs.find((log) => log.scene === "workflow:video_generate");
    expect(videoLog).toMatchObject({
      points: -120,
      balance: 44,
      refType: "workflow_node",
      refId: "88:4",
    });
    const visionLog = workflowLogs.find((log) => log.scene === "workflow:image_understand");
    expect(visionLog).toMatchObject({
      points: -1,
      balance: 43,
      refType: "workflow_node",
      refId: "88:6",
      remark: "工作流「图片理解」消耗（缓存命中 80.0%）",
    });
    expect(workflowLogs.filter((log) => log.refId === "88:5")).toHaveLength(0);
  }, 60_000);
});
