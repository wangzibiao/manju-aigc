import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { POST as frontCreatePost } from "@/app/api/front/generation/create/route";
import { loadFrontBillingPoints, resolveGenerationBilling } from "@/server/billing-points";
import { billingMatrixOverview, updateChannelCost } from "@/server/billing";
import {
  computeCostCents,
  computeCostYuan,
  evaluateCost,
  isPeakCostTime,
  mergeCostPricingParams,
  parseCostPricingInput,
  readCostPricing,
  summarizeCostPricing,
} from "@/server/cost-pricing";
import { db } from "@/server/db";
import {
  aiTasks,
  apiConfigs,
  apiMethods,
  auditLogs,
  modelCalls,
  pointLogs,
  runSteps,
  runs,
  userSessions,
  users,
} from "@/server/db/schema";
import { chatCompletion, loadSceneConfigs } from "@/server/ai";
import { executeSyncOpenApiMethod } from "@/server/open-api-ai-sync";
import type { ApiMethodItem } from "@/server/api-methods/store";
import type { ResolvedChannel } from "@/server/api-methods/routing";
import { adjustUserPoints } from "@/server/user-store";

import { TestContext } from "./helpers";

const ctx = new TestContext();

vi.mock("@/server/providers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/providers")>();
  return {
    ...actual,
    submitGenerate: vi.fn(async () => ({
      status: "succeeded" as const,
      providerTaskId: "",
      progress: 100 as const,
      assets: [
        {
          url: "https://mock.local/cost-out.jpg",
          mime: "image/jpeg",
          file_name: "cost-out.jpg",
        },
      ],
      message: "mock cost ok",
    })),
  };
});

vi.mock("@/server/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/ai")>();
  return {
    ...actual,
    chatCompletion: vi.fn(
      async (
        _config: unknown,
        _messages: unknown,
        options?: {
          onUsage?: (usage: {
            inputTokens: number;
            outputTokens: number;
            cacheHitTokens?: number;
            cacheMissTokens?: number;
          }) => void;
        },
      ) => {
        options?.onUsage?.({ inputTokens: 10, outputTokens: 8 });
        return "同步输出";
      },
    ),
  };
});

type MethodSnapshot = typeof apiMethods.$inferSelect;

let owner: typeof users.$inferSelect;
let sessionToken = "";
let imageProvider = "";
let imageConfigId = 0;
let chatConfigId = 0;
const configIds: number[] = [];
let methodRowId = 0;
let methodCreated = false;
let methodSnapshot: MethodSnapshot | null = null;

async function createTempConfig(input: {
  label: string;
  scene: string;
  model: string;
  params?: Record<string, unknown>;
}): Promise<typeof apiConfigs.$inferSelect> {
  const [row] = await db
    .insert(apiConfigs)
    .values({
      name: ctx.name(input.label),
      provider: ctx.name(`prov_${input.label}`),
      baseUrl: "https://mock.local",
      apiKey: "test-key",
      model: input.model,
      status: 1,
      config: { scene: input.scene, priority: -999, params: input.params ?? {} },
    })
    .returning();
  if (!row) throw new Error("创建临时通道失败");
  configIds.push(row.id);
  return row;
}

async function ensureMatrixRow(points: number): Promise<void> {
  const [existing] = await db
    .select()
    .from(apiMethods)
    .where(eq(apiMethods.key, "image_generate"))
    .limit(1);
  if (existing) {
    if (!methodCreated && !methodSnapshot) {
      methodSnapshot = existing;
    }
    methodRowId = existing.id;
    await db
      .update(apiMethods)
      .set({ point: points, status: 1, updateTime: new Date() })
      .where(eq(apiMethods.id, existing.id));
    return;
  }
  const [created] = await db
    .insert(apiMethods)
    .values({
      key: "image_generate",
      name: "图片生成",
      type: "image",
      billingMode: "per_call",
      point: points,
      unit: "张",
      status: 1,
      syncSource: "custom",
    })
    .returning();
  if (!created) throw new Error("创建接口方法测试行失败");
  methodRowId = created.id;
  methodCreated = true;
}

beforeAll(async () => {
  owner = await ctx.createUser("cost_owner");
  sessionToken = `zz_cost_${ctx.suffix}`.slice(0, 64);
  await db.insert(userSessions).values({
    token: sessionToken,
    userId: owner.id,
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  await adjustUserPoints({
    userId: owner.id,
    points: 50,
    scene: "test_topup",
    remark: "成本计费测试预置点数",
  });
  const imageConfig = await createTempConfig({
    label: "img_cost",
    scene: "image_generate",
    model: `mock-img-${ctx.suffix}`,
    params: { cost_unit: "per_image", cost_price_cents: 25, poll_path: "/v1/tasks/{id}" },
  });
  imageProvider = imageConfig.provider;
  imageConfigId = imageConfig.id;
}, 60_000);

afterAll(async () => {
  if (methodRowId) {
    if (methodSnapshot && !methodCreated) {
      await db
        .update(apiMethods)
        .set({
          point: methodSnapshot.point,
          priceTiers: methodSnapshot.priceTiers,
          status: methodSnapshot.status,
          updateTime: methodSnapshot.updateTime,
        })
        .where(eq(apiMethods.id, methodRowId));
    } else {
      await db.delete(apiMethods).where(eq(apiMethods.id, methodRowId));
    }
  }
  if (configIds.length) {
    await db
      .delete(auditLogs)
      .where(inArray(auditLogs.targetId, configIds.map((id) => String(id))));
    await db.delete(apiConfigs).where(inArray(apiConfigs.id, configIds));
  }
  const ownedRuns = await db
    .select({ id: runs.id })
    .from(runs)
    .where(eq(runs.userId, owner.id));
  if (ownedRuns.length) {
    await db.delete(runSteps).where(inArray(runSteps.runId, ownedRuns.map((row) => row.id)));
    await db.delete(runs).where(inArray(runs.id, ownedRuns.map((row) => row.id)));
  }
  await db.delete(modelCalls).where(eq(modelCalls.userId, owner.id));
  await ctx.cleanup();
}, 60_000);

describe("成本计价模型", () => {
  it("支持按次、按张、按秒（360P/480P/540P/720P/1080P 档位）、按分钟、按万字符、按千/百万 Token", () => {
    const perCall = parseCostPricingInput({ costUnit: "per_call", priceCents: 5 });
    expect(computeCostCents(perCall, { units: 3, unitLabel: "call" })).toBe(5);

    const perImage = parseCostPricingInput({ costUnit: "per_image", priceCents: 25 });
    expect(computeCostCents(perImage, { units: 2, unitLabel: "image" })).toBe(50);
    expect(computeCostCents(perImage, { images: 4 })).toBe(100);

    const perSecond = parseCostPricingInput({
      costUnit: "per_second",
      priceCents: 50,
      resolutionPrices: { "360P": 20, "480P": 30, "540P": 45, "720P": 60, "1080P": 120 },
    });
    expect(computeCostCents(perSecond, { seconds: 5, resolution: "360p" })).toBe(100);
    expect(computeCostCents(perSecond, { seconds: 5, resolution: "540P" })).toBe(225);
    expect(
      computeCostCents(perSecond, { seconds: 5, resolution: "1080p" }),
    ).toBe(600);
    // 未匹配到档位时回退 720P（60 分/秒）。
    expect(computeCostCents(perSecond, { seconds: 5, resolution: "4K" })).toBe(300);

    const perMinute = parseCostPricingInput({ costUnit: "per_minute", priceCents: 60 });
    expect(computeCostCents(perMinute, { seconds: 90 })).toBe(90);

    const perChars = parseCostPricingInput({ costUnit: "per_10k_chars", priceCents: 100 });
    expect(computeCostCents(perChars, { chars: 5000 })).toBe(50);

    const perTokens = parseCostPricingInput({
      costUnit: "per_1k_tokens",
      inputPriceCents: 100,
      outputPriceCents: 200,
    });
    expect(computeCostCents(perTokens, { inputTokens: 10, outputTokens: 8 })).toBeCloseTo(2.6, 6);
    expect(computeCostYuan({ input_price_per_1k_cents: 100, output_price_per_1k_cents: 200 }, {
      inputTokens: 10,
      outputTokens: 8,
    })).toBeCloseTo(0.026, 6);

    const perMillion = parseCostPricingInput({
      costUnit: "per_1m_tokens",
      inputPriceCents: 100,
      outputPriceCents: 400,
      cacheHitInputPriceCents: 2,
    });
    expect(
      computeCostCents(perMillion, {
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
        cacheHitTokens: 0,
      }),
    ).toBeCloseTo(500, 6);
    const cached = evaluateCost(perMillion, {
      inputTokens: 1_000_000,
      outputTokens: 500_000,
      cacheHitTokens: 800_000,
      cacheMissTokens: 200_000,
    });
    // 命中 0.8M × 2 分 + 未命中 0.2M × 100 分 + 输出 0.5M × 400 分 = 221.6 分
    expect(cached.cents).toBeCloseTo(221.6, 6);
    expect(cached.cacheHitTokens).toBe(800_000);
    expect(cached.cacheMissTokens).toBe(200_000);
    // 只给命中/未命中、不给 inputTokens 时也能汇总
    expect(
      computeCostCents(perMillion, {
        cacheHitTokens: 1_000_000,
        cacheMissTokens: 1_000_000,
        outputTokens: 0,
      }),
    ).toBeCloseTo(102, 6);
    // 未单独配置缓存命中价时，命中部分回退到未命中输入价
    const noCachePrice = parseCostPricingInput({
      costUnit: "per_1m_tokens",
      inputPriceCents: 100,
    });
    expect(
      computeCostCents(noCachePrice, {
        inputTokens: 1_000_000,
        cacheHitTokens: 500_000,
      }),
    ).toBeCloseTo(100, 6);
  });

  it("按 DeepSeek 规则判断峰时：工作日时段峰时、周末与节假日闲时、边界不含结束时间", () => {
    const pricing = parseCostPricingInput({
      costUnit: "per_1m_tokens",
      inputPriceCents: 100,
      outputPriceCents: 400,
      cacheHitInputPriceCents: 2,
      peakMultiplier: 2,
      peakWeekdays: [1, 2, 3, 4, 5],
      peakWindows: "09:00-12:00, 14:00-18:00",
      peakHolidays: "2026-12-23",
    });
    expect(pricing.peakRules.windows).toEqual([
      { start: "09:00", end: "12:00" },
      { start: "14:00", end: "18:00" },
    ]);
    const usage = {
      inputTokens: 800_000,
      cacheHitTokens: 800_000,
      cacheMissTokens: 0,
      outputTokens: 100_000,
    };
    // 2026-12-22（周二）北京时间 10:00 → 峰时
    const peak = evaluateCost(pricing, { ...usage, at: "2026-12-22T02:00:00Z" });
    // 闲时成本：0.8M × 2 + 0.1M × 400 = 41.6 分；峰时翻倍 83.2 分
    expect(peak.isPeak).toBe(true);
    expect(peak.peakMultiplier).toBe(2);
    expect(peak.cents).toBeCloseTo(83.2, 6);
    // 同日 12:00（结束时点不含）→ 闲时
    const boundary = evaluateCost(pricing, { ...usage, at: "2026-12-22T04:00:00Z" });
    expect(boundary.isPeak).toBe(false);
    expect(boundary.cents).toBeCloseTo(41.6, 6);
    // 同日 15:00 → 峰时
    expect(isPeakCostTime(pricing.peakRules, "2026-12-22T07:00:00Z")).toBe(true);
    // 2026-12-23 为节假日 → 闲时
    const holiday = evaluateCost(pricing, { ...usage, at: "2026-12-23T02:00:00Z" });
    expect(holiday.isPeak).toBe(false);
    expect(holiday.cents).toBeCloseTo(41.6, 6);
    // 2026-12-26 周六 10:00 → 闲时
    expect(isPeakCostTime(pricing.peakRules, "2026-12-26T02:00:00Z")).toBe(false);
    const summary = summarizeCostPricing(pricing);
    expect(summary).toContain("缓存命中 ¥0.02/百万Token");
    expect(summary).toContain("未命中 ¥1.00/百万Token");
    expect(summary).toContain("输出 ¥4.00/百万Token");
    expect(summary).toContain("峰时 ×2（周一至周五 09:00-12:00、14:00-18:00）");
  });

  it("按百万 Token 的缓存与峰谷参数校验", () => {
    expect(() =>
      parseCostPricingInput({ costUnit: "per_1m_tokens", inputPriceCents: 0, outputPriceCents: 0 }),
    ).toThrow("按百万 Token 计费时，输入或输出单价至少填写一项");
    expect(() =>
      parseCostPricingInput({
        costUnit: "per_1m_tokens",
        inputPriceCents: 100,
        peakMultiplier: 0.5,
      }),
    ).toThrow("峰时倍率必须是不小于 1 的数字");
    expect(() =>
      parseCostPricingInput({
        costUnit: "per_1m_tokens",
        inputPriceCents: 100,
        peakMultiplier: 11,
      }),
    ).toThrow("峰时倍率不能超过 10");
    expect(() =>
      parseCostPricingInput({
        costUnit: "per_1m_tokens",
        inputPriceCents: 100,
        peakMultiplier: 2,
        peakWeekdays: [1, 2, 3, 4, 5],
      }),
    ).toThrow("请至少填写一个峰时时段");
    expect(() =>
      parseCostPricingInput({
        costUnit: "per_1m_tokens",
        inputPriceCents: 100,
        peakMultiplier: 2,
        peakWindows: "09:00-12:00",
        peakWeekdays: [],
      }),
    ).toThrow("请至少选择一天");
    expect(() =>
      parseCostPricingInput({
        costUnit: "per_1m_tokens",
        inputPriceCents: 100,
        peakWindows: "25:00-12:00",
      }),
    ).toThrow("峰时时段格式错误");
    expect(() =>
      parseCostPricingInput({
        costUnit: "per_1m_tokens",
        inputPriceCents: 100,
        peakWindows: "12:00-09:00",
      }),
    ).toThrow("开始时间必须早于结束时间");
    expect(() =>
      parseCostPricingInput({
        costUnit: "per_1m_tokens",
        inputPriceCents: 100,
        peakHolidays: "2026-02-30",
      }),
    ).toThrow("节假日日期格式错误");
    expect(() =>
      parseCostPricingInput({
        costUnit: "per_1m_tokens",
        inputPriceCents: 100,
        peakTimezone: "Mars/Olympus",
      }),
    ).toThrow("峰时时区无效");
    expect(() =>
      parseCostPricingInput({
        costUnit: "per_1m_tokens",
        inputPriceCents: 100,
        peakWeekdays: ["周八"],
      }),
    ).toThrow("峰时星期配置错误");
  });

  it("兼容旧版价格参数并保留适配器参数", () => {
    const legacyCall = readCostPricing({ price_per_call_cents: 12, poll_path: "/tasks/{id}" });
    expect(legacyCall).toMatchObject({ unit: "per_call", priceCents: 12, configured: true });

    const legacyVideo = readCostPricing({
      price_per_second_cents: 20,
      cost_resolution_prices: { "720p": 60 },
    });
    expect(legacyVideo.unit).toBe("per_second");
    expect(legacyVideo.resolutionPrices).toEqual({ "720P": 60 });

    const pricing = parseCostPricingInput({
      costUnit: "per_second",
      resolutionPrices: { "480P": 30, "720P": 60 },
    });
    const merged = mergeCostPricingParams(
      {
        poll_path: "/v1/tasks/{id}",
        resolution: "720P",
        price_per_call_cents: 9,
        cost_price_cents: 9,
      },
      pricing,
    );
    expect(merged).toMatchObject({
      poll_path: "/v1/tasks/{id}",
      resolution: "720P",
      cost_unit: "per_second",
      cost_price_cents: 0,
      cost_resolution_prices: { "480P": 30, "720P": 60 },
    });
    expect(merged.price_per_call_cents).toBeUndefined();
    expect(summarizeCostPricing(pricing)).toContain("480P ¥0.30/秒");
  });

  it("拒绝非法或不完整的成本配置", () => {
    expect(() => parseCostPricingInput({ costUnit: "unknown", priceCents: 1 })).toThrow(
      "请选择成本计价方式",
    );
    expect(() => parseCostPricingInput({ costUnit: "per_call", priceCents: 0 })).toThrow(
      "请填写大于 0 的单位成本",
    );
    expect(() =>
      parseCostPricingInput({ costUnit: "per_1k_tokens", inputPriceCents: 0, outputPriceCents: 0 }),
    ).toThrow("至少填写一项");
    expect(() => parseCostPricingInput({ costUnit: "per_second" })).toThrow("基础单价或至少一个分辨率档位");
    expect(() => parseCostPricingInput({ costUnit: "per_call", priceCents: -1 })).toThrow("不小于 0");
  });
});

describe("后台成本配置与智能选项", () => {
  it("保存渠道成本时保留适配器参数，并可回读概览与下拉选项", async () => {
    await expect(
      updateChannelCost("test-admin", {
        configId: imageConfigId,
        costUnit: "per_call",
        priceCents: 0,
      }),
    ).rejects.toThrow("请填写大于 0 的单位成本");

    const updated = await updateChannelCost("test-admin", {
      configId: imageConfigId,
      costUnit: "per_second",
      priceCents: 50,
      resolutionPrices: { "720P": 60, "1080P": 120 },
    });
    expect(updated.summary).toContain("720P ¥0.60/秒");

    const [row] = await db.select().from(apiConfigs).where(eq(apiConfigs.id, imageConfigId));
    const config = (row?.config ?? {}) as Record<string, unknown>;
    const params = (config.params ?? {}) as Record<string, unknown>;
    expect(config.scene).toBe("image_generate");
    expect(params).toMatchObject({
      poll_path: "/v1/tasks/{id}",
      cost_unit: "per_second",
      cost_price_cents: 50,
      cost_resolution_prices: { "720P": 60, "1080P": 120 },
    });

    const overview = await billingMatrixOverview();
    const channel = overview.channels.find((item) => item.id === imageConfigId);
    expect(channel).toMatchObject({
      configured: true,
      costUnit: "per_second",
      toolKey: "image_generate",
    });
    expect(channel?.summary).toContain("1080P ¥1.20/秒");
    expect(overview.options.costUnits).toHaveLength(7);
    expect(overview.options.resolutions).toEqual(["360P", "480P", "540P", "720P", "1080P", "2K", "4K"]);
    expect(overview.options.memberLevels.map((item) => item.value)).toContain("all");
    const imageTool = overview.options.tools.find((item) => item.value === "image_generate");
    expect(imageTool?.models).toContain(`mock-img-${ctx.suffix}`);
    expect(imageTool?.models[0]).toBe("all");

    const auditRows = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.targetId, String(imageConfigId)));
    expect(auditRows.some((item) => item.action === "billing.channel_cost.update")).toBe(true);

    // 切回按张计价：旧成本键必须清理，适配器参数继续保留。
    await updateChannelCost("test-admin", {
      configId: imageConfigId,
      costUnit: "per_image",
      priceCents: 25,
    });
    const [latest] = await db.select().from(apiConfigs).where(eq(apiConfigs.id, imageConfigId));
    const latestParams = ((latest?.config as Record<string, unknown>)?.params ?? {}) as Record<
      string,
      unknown
    >;
    expect(latestParams.cost_unit).toBe("per_image");
    expect(latestParams.cost_price_cents).toBe(25);
    expect(latestParams.cost_resolution_prices).toBeUndefined();
    expect(latestParams.poll_path).toBe("/v1/tasks/{id}");
  });

  it("按百万 Token 保存缓存命中与峰谷规则，可回读并在切换计价方式时清理", async () => {
    const row = await createTempConfig({
      label: "deepseek_cost",
      scene: "copy_generate",
      model: "deepseek-flash",
      params: { poll_path: "/v1/chat/completions" },
    });
    const updated = await updateChannelCost("test-admin", {
      configId: row.id,
      costUnit: "per_1m_tokens",
      inputPriceCents: 100,
      outputPriceCents: 400,
      cacheHitInputPriceCents: 2,
      peakMultiplier: 2,
      peakTimezone: "Asia/Shanghai",
      peakWeekdays: [1, 2, 3, 4, 5],
      peakWindows: "09:00-12:00, 14:00-18:00",
      peakHolidays: "2026-10-01",
    });
    expect(updated.summary).toContain("缓存命中 ¥0.02/百万Token");
    expect(updated.summary).toContain("未命中 ¥1.00/百万Token");
    expect(updated.summary).toContain("峰时 ×2（周一至周五 09:00-12:00、14:00-18:00）");

    const [saved] = await db.select().from(apiConfigs).where(eq(apiConfigs.id, row.id));
    const savedParams = ((saved?.config as Record<string, unknown>)?.params ?? {}) as Record<
      string,
      unknown
    >;
    expect(savedParams).toMatchObject({
      poll_path: "/v1/chat/completions",
      cost_unit: "per_1m_tokens",
      input_price_per_1m_cents: 100,
      output_price_per_1m_cents: 400,
      cache_hit_input_price_per_1m_cents: 2,
      cost_peak_multiplier: 2,
      cost_peak_timezone: "Asia/Shanghai",
      cost_peak_weekdays: [1, 2, 3, 4, 5],
      cost_peak_windows: [
        { start: "09:00", end: "12:00" },
        { start: "14:00", end: "18:00" },
      ],
      cost_peak_holidays: ["2026-10-01"],
    });

    const overview = await billingMatrixOverview();
    const channel = overview.channels.find((item) => item.id === row.id);
    expect(channel).toMatchObject({
      configured: true,
      costUnit: "per_1m_tokens",
      cacheHitInputPriceCents: 2,
      peakMultiplier: 2,
    });
    expect(channel?.peakRules?.windows).toHaveLength(2);
    expect(channel?.summary).toContain("峰时 ×2");

    // 取消峰谷：倍率回退为 1 并移除时段与节假日
    await updateChannelCost("test-admin", {
      configId: row.id,
      costUnit: "per_1m_tokens",
      inputPriceCents: 100,
      outputPriceCents: 400,
      cacheHitInputPriceCents: 2,
      peakMultiplier: 1,
    });
    const [noPeak] = await db.select().from(apiConfigs).where(eq(apiConfigs.id, row.id));
    const noPeakParams = ((noPeak?.config as Record<string, unknown>)?.params ?? {}) as Record<
      string,
      unknown
    >;
    expect(noPeakParams.cost_peak_multiplier).toBe(1);
    expect(noPeakParams.cost_peak_windows).toBeUndefined();
    expect(noPeakParams.cost_peak_holidays).toBeUndefined();

    // 切换为按千 Token：百万 Token、缓存与峰谷键全部清理
    await updateChannelCost("test-admin", {
      configId: row.id,
      costUnit: "per_1k_tokens",
      inputPriceCents: 1,
      outputPriceCents: 2,
    });
    const [switched] = await db.select().from(apiConfigs).where(eq(apiConfigs.id, row.id));
    const switchedParams = ((switched?.config as Record<string, unknown>)?.params ?? {}) as Record<
      string,
      unknown
    >;
    expect(switchedParams.cost_unit).toBe("per_1k_tokens");
    expect(switchedParams.input_price_per_1m_cents).toBeUndefined();
    expect(switchedParams.cache_hit_input_price_per_1m_cents).toBeUndefined();
    expect(switchedParams.cost_peak_multiplier).toBeUndefined();
    expect(switchedParams.cost_peak_windows).toBeUndefined();
    expect(switchedParams.poll_path).toBe("/v1/chat/completions");
  });
});

describe("扣点与上游成本联动", () => {
  it("前台展示与自动扣点同源，任务成功后写入实例成本、调用成本与 Run 成本", async () => {
    await ensureMatrixRow(17);
    const costs = await loadFrontBillingPoints();
    expect(costs.image_generate).toBe(17);

    const billing = await resolveGenerationBilling({ type: "image", scene: "image_generate" });
    expect(billing).toMatchObject({ points: 17, scene: "image_generate", tool: "image_generate" });

    const form = new FormData();
    form.set("type", "image");
    form.set("prompt", "成本核算测试图");
    form.set("provider", imageProvider);
    form.set("aspect_ratio", "1:1");
    const response = await frontCreatePost(
      new Request("http://local/api/front/generation/create", {
        method: "POST",
        headers: { "x-user-token": sessionToken },
        body: form,
      }),
    );
    const body = (await response.json()) as { code: number; message: string; data: { id: number } };
    expect(body.code).toBe(0);

    const [task] = await db.select().from(aiTasks).where(eq(aiTasks.id, body.data.id));
    expect(task).toMatchObject({
      state: "succeeded",
      pointsCost: 17,
      pointsCharged: 17,
      pointsRefunded: 0,
      units: 1,
      unitLabel: "image",
    });
    // 按张 25 分 × 1 张 = 0.25 元
    expect(Number(task?.upstreamCost)).toBeCloseTo(0.25, 6);

    const [call] = await db
      .select()
      .from(modelCalls)
      .where(eq(modelCalls.userId, owner.id));
    expect(call).toBeTruthy();
    expect(call.status).toBe("succeeded");
    expect(Number(call.rawCost)).toBeCloseTo(0.25, 6);

    const taskRun = await db
      .select()
      .from(runs)
      .where(eq(runs.userId, owner.id))
      .orderBy(runs.id);
    expect(taskRun.length).toBeGreaterThan(0);
    expect(Number(taskRun[taskRun.length - 1]?.actualCost)).toBeCloseTo(0.25, 6);

    const [userRow] = await db
      .select({ points: users.points })
      .from(users)
      .where(eq(users.id, owner.id));
    expect(userRow?.points).toBe(33);

    const logs = await db
      .select()
      .from(pointLogs)
      .where(eq(pointLogs.userId, owner.id));
    expect(logs.some((log) => log.scene === "ai:image_generate" && log.points === -17)).toBe(true);
  });

  it("售价按分辨率档位命中，未设置档位时回退基础扣点", async () => {
    await ensureMatrixRow(17);
    await db
      .update(apiMethods)
      .set({ priceTiers: { "720P": 25, "1080P": 40 }, updateTime: new Date() })
      .where(eq(apiMethods.id, methodRowId));

    const costs = await loadFrontBillingPoints();
    expect(costs.image_generate).toBe(17);
    expect(costs["image_generate@720P"]).toBe(25);
    expect(costs["image_generate@1080P"]).toBe(40);

    expect(
      (await resolveGenerationBilling({ type: "image", scene: "image_generate", resolution: "1080p" }))
        ?.points,
    ).toBe(40);
    expect(
      (await resolveGenerationBilling({ type: "image", scene: "image_generate", resolution: "480P" }))
        ?.points,
    ).toBe(17);
    expect((await resolveGenerationBilling({ type: "image", scene: "image_generate" }))?.points).toBe(
      17,
    );

    const overview = await billingMatrixOverview();
    const item = overview.methods.find((entry) => entry.key === "image_generate");
    expect(item?.priceTiers).toEqual({ "720P": 25, "1080P": 40 });
    expect(item?.priceTierSummary).toBe("基础 17 点 · 720P 25 点 / 1080P 40 点");

    await db
      .update(apiMethods)
      .set({ priceTiers: {}, updateTime: new Date() })
      .where(eq(apiMethods.id, methodRowId));
  }, 60_000);

  it("同步接口按 Token 用量记录上游成本与调用扣点", async () => {
    const chatConfig = await createTempConfig({
      label: "chat_cost",
      scene: "copy_generate",
      model: `mock-chat-${ctx.suffix}`,
    });
    chatConfigId = chatConfig.id;
    await updateChannelCost("test-admin", {
      configId: chatConfigId,
      costUnit: "per_1k_tokens",
      inputPriceCents: 100,
      outputPriceCents: 200,
    });

    const sceneConfigs = await loadSceneConfigs("copy_generate");
    const sceneConfig = sceneConfigs.find((item) => item.id === chatConfigId);
    expect(sceneConfig).toBeTruthy();
    const channels: ResolvedChannel[] = [
      {
        provider: chatConfig.provider,
        apiConfigId: chatConfig.id,
        protocol: "",
        model: chatConfig.model,
        config: sceneConfig!,
      },
    ];
    const method: ApiMethodItem = {
      id: 0,
      key: "copy_generate",
      name: "测试文案",
      category: "text",
      description: "",
      type: "text",
      capability: "text.generate",
      provider: chatConfig.provider,
      apiConfigId: chatConfig.id,
      billingMode: "per_call",
      point: 3,
      unit: "call",
      priceTiers: {},
      priceRules: { inputPoint: 0, outputPoint: 0 },
      dynamicRules: {
        cacheHitMultiplier: 1,
        peakMultiplier: 1,
        peakRules: { timezone: "Asia/Shanghai", weekdays: [], windows: [], holidays: [] },
      },
      qps: 0,
      status: 1,
      enabled: true,
      sort: 0,
      requestSchema: {},
      responseSchema: {},
      content: "",
      syncSource: "",
      createTime: "",
      updateTime: "",
    };

    const task = await executeSyncOpenApiMethod({
      userId: owner.id,
      clientId: 0,
      method,
      data: { prompt: "你好" },
      idempotencyKey: `cost-sync-${ctx.suffix}`,
      channels,
    });
    expect(task.state).toBe("succeeded");
    expect(task.units).toBe(18);
    expect(task.unitLabel).toBe("token");
    expect(task.pointsCharged).toBe(3);
    // 10/1000*100 + 8/1000*200 = 2.6 分 = 0.026 元
    expect(Number(task.upstreamCost)).toBeCloseTo(0.026, 6);

    const [call] = await db
      .select()
      .from(modelCalls)
      .where(eq(modelCalls.requestHash, `cost-sync-${ctx.suffix}`));
    expect(call?.units).toBe(18);
    expect(call?.unitLabel).toBe("token");
    expect(Number(call?.rawCost)).toBeCloseTo(0.026, 6);
  });

  it("按百万 Token 同步接口按缓存命中/未命中与峰时倍率核算并写入调用台账", async () => {
    const cacheConfig = await createTempConfig({
      label: "chat_cache_cost",
      scene: "copy_generate",
      model: `deepseek-flash-${ctx.suffix}`,
    });
    await updateChannelCost("test-admin", {
      configId: cacheConfig.id,
      costUnit: "per_1m_tokens",
      inputPriceCents: 100,
      outputPriceCents: 400,
      cacheHitInputPriceCents: 2,
      peakMultiplier: 2,
      peakWeekdays: [1, 2, 3, 4, 5],
      peakWindows: "09:00-12:00, 14:00-18:00",
    });
    const sceneConfigs = await loadSceneConfigs("copy_generate");
    const sceneConfig = sceneConfigs.find((item) => item.id === cacheConfig.id);
    expect(sceneConfig).toBeTruthy();
    const channels: ResolvedChannel[] = [
      {
        provider: cacheConfig.provider,
        apiConfigId: cacheConfig.id,
        protocol: "",
        model: cacheConfig.model,
        config: sceneConfig!,
      },
    ];
    const method: ApiMethodItem = {
      id: 0,
      key: "copy_generate",
      name: "测试缓存峰谷文案",
      category: "text",
      description: "",
      type: "text",
      capability: "text.generate",
      provider: cacheConfig.provider,
      apiConfigId: cacheConfig.id,
      billingMode: "per_call",
      point: 3,
      unit: "call",
      priceTiers: {},
      priceRules: { inputPoint: 0, outputPoint: 0 },
      dynamicRules: {
        cacheHitMultiplier: 1,
        peakMultiplier: 1,
        peakRules: { timezone: "Asia/Shanghai", weekdays: [], windows: [], holidays: [] },
      },
      qps: 0,
      status: 1,
      enabled: true,
      sort: 0,
      requestSchema: {},
      responseSchema: {},
      content: "",
      syncSource: "",
      createTime: "",
      updateTime: "",
    };

    vi.mocked(chatCompletion).mockImplementationOnce(async (_config, _messages, options) => {
      options?.onUsage?.({
        inputTokens: 1_000_000,
        outputTokens: 500_000,
        cacheHitTokens: 800_000,
        cacheMissTokens: 200_000,
      });
      return "缓存峰谷输出";
    });

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T02:00:00Z"));
    let task: Awaited<ReturnType<typeof executeSyncOpenApiMethod>>;
    try {
      task = await executeSyncOpenApiMethod({
        userId: owner.id,
        clientId: 0,
        method,
        data: { prompt: "你好" },
        idempotencyKey: `cost-sync-cache-${ctx.suffix}`,
        channels,
      });
    } finally {
      vi.useRealTimers();
    }

    expect(task.state).toBe("succeeded");
    expect(task.units).toBe(1_500_000);
    expect(task.unitLabel).toBe("token");
    expect(task.pointsCharged).toBe(3);
    // 闲时 221.6 分 × 峰时 2 倍 = 443.2 分 = 4.432 元
    expect(Number(task.upstreamCost)).toBeCloseTo(4.432, 6);

    const [call] = await db
      .select()
      .from(modelCalls)
      .where(eq(modelCalls.requestHash, `cost-sync-cache-${ctx.suffix}`));
    expect(Number(call?.rawCost)).toBeCloseTo(4.432, 6);
    const meta = (call?.meta ?? {}) as Record<string, unknown>;
    expect(meta).toMatchObject({
      cost_unit: "per_1m_tokens",
      input_tokens: 1_000_000,
      output_tokens: 500_000,
      cache_hit_tokens: 800_000,
      cache_miss_tokens: 200_000,
      is_peak: true,
      peak_multiplier: 2,
      called_at: "2026-12-22T02:00:00.000Z",
    });
  });
});
