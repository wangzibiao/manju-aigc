import { inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { apiMethods, auditLogs, pointLogs, runSteps } from "@/server/db/schema";
import {
  calculateBillingPoints,
  normalizeBillingPriceTiers,
  parseBillingDynamicRulesInput,
  parseBillingPriceTiersInput,
  prechargeBillingPoints,
  resolveBillingTierPoints,
  settleBillingPoints,
  summarizeBillingDynamicRules,
  summarizeBillingPriceTiers,
  type BillingDynamicRules,
  type BillingUsageSummary,
} from "@/server/billing-dynamic";
import { billingMatrixOverview } from "@/server/billing";
import {
  resolveToolBillingRow,
  type BillingMatrixRow,
  type ResolvedBilling,
} from "@/server/billing-points";
import { methodPricingFromRow } from "@/server/method-pricing";
import { updateApiMethod } from "@/server/api-methods/store";
import { chargeStep, getRunLedger, refundStep, settleStep } from "@/server/runs/billing";
import { createSkillRun } from "@/server/runs/create";
import { createSkill, publishSkillVersion } from "@/server/skills/versioning";
import { chargeTool, linkToolCharge, refundToolCharge, settleToolCharge } from "@/server/tool-billing";
import { adjustUserPoints, findUserById } from "@/server/user-store";
import { chargeWorkflowNode, loadBillingDynamicRules } from "@/server/workflow-billing";

import { TestContext } from "./helpers";

const ctx = new TestContext();
const adminId = ctx.name("admin");
const methodIds: number[] = [];
const skillIds: number[] = [];
let skillSeq = 0;

const PEAK_AT = new Date("2026-12-23T02:00:00Z"); // 周三 10:00 北京时间，峰时
const OFF_PEAK_AT = new Date("2026-12-23T04:00:00Z"); // 周三 12:00，午间闲时
const WEEKEND_AT = new Date("2026-12-26T02:00:00Z"); // 周六 10:00，闲时

const dynamicRules: BillingDynamicRules = {
  cacheHitMultiplier: 0.2,
  peakMultiplier: 2,
  peakRules: {
    timezone: "Asia/Shanghai",
    weekdays: [1, 2, 3, 4, 5],
    windows: [
      { start: "09:00", end: "12:00" },
      { start: "14:00", end: "18:00" },
    ],
    holidays: [],
  },
};

const halfHitUsage: BillingUsageSummary = {
  inputTokens: 1000,
  outputTokens: 100,
  cacheHitTokens: 800,
  cacheMissTokens: 200,
  calls: 1,
};

afterAll(async () => {
  if (methodIds.length) {
    await db.delete(apiMethods).where(inArray(apiMethods.id, methodIds));
    await db
      .delete(auditLogs)
      .where(inArray(auditLogs.targetId, methodIds.map((id) => String(id))));
  }
  if (skillIds.length) {
    const { skillVersions, skills } = await import("@/server/db/schema");
    await db.delete(skillVersions).where(inArray(skillVersions.skillId, skillIds));
    await db.delete(skills).where(inArray(skills.id, skillIds));
  }
  await ctx.cleanup();
}, 60_000);

async function insertMethod(input: {
  key: string;
  points: number;
  rules?: BillingDynamicRules;
  priceTiers?: Record<string, number>;
}) {
  const key = input.key.trim().toLowerCase();
  const [row] = await db
    .insert(apiMethods)
    .values({
      key,
      name: input.key,
      type: "text",
      billingMode: "per_call",
      point: input.points,
      unit: "次",
      priceTiers: normalizeBillingPriceTiers(input.priceTiers ?? {}),
      dynamicRules: input.rules ?? {},
      status: 1,
      syncSource: "custom",
    })
    .returning();
  if (!row) throw new Error("创建接口方法失败");
  methodIds.push(row.id);
  return row;
}

async function insertMatrix(input: {
  tool: string;
  points: number;
  rules?: BillingDynamicRules;
}) {
  return insertMethod({ key: input.tool, points: input.points, rules: input.rules });
}

async function fundedUser(label: string, points: number) {
  const user = await ctx.createUser(label);
  await adjustUserPoints({ userId: user.id, points, scene: "recharge", remark: "测试充值" });
  return user;
}

function resolvedBilling(tool: string, points: number): ResolvedBilling {
  const pricing = methodPricingFromRow({
    key: tool,
    billingMode: "per_call",
    point: points,
    unit: "次",
    priceTiers: {},
    priceRules: {},
    dynamicRules,
  });
  return {
    tool,
    scene: tool,
    points,
    remark: "动态计费测试",
    dynamicRules,
    pricing,
    usage: {},
  };
}

describe("动态倍率规则解析与扣点计算", () => {
  it("严格校验缓存倍率与峰谷参数", () => {
    expect(parseBillingDynamicRulesInput({}).cacheHitMultiplier).toBe(1);
    expect(() => parseBillingDynamicRulesInput({ cacheHitMultiplier: 1.5 })).toThrow(
      "缓存命中倍率",
    );
    expect(() => parseBillingDynamicRulesInput({ peakMultiplier: 0.5 })).toThrow(
      "峰时倍率",
    );
    expect(() =>
      parseBillingDynamicRulesInput({
        peakMultiplier: 2,
        peakRules: { weekdays: [], windows: ["09:00-12:00"] },
      }),
    ).toThrow("至少选择一天");
    expect(() =>
      parseBillingDynamicRulesInput({
        peakMultiplier: 2,
        peakRules: { weekdays: [1], windows: [] },
      }),
    ).toThrow("峰时时段");
    expect(() => parseBillingDynamicRulesInput("[1,2]")).toThrow("JSON 对象");
  });

  it("生成规则摘要用于后台列表展示", () => {
    expect(summarizeBillingDynamicRules(dynamicRules)).toContain("缓存命中 ×0.2");
    expect(summarizeBillingDynamicRules(dynamicRules)).toContain("峰时 ×2");
    expect(
      summarizeBillingDynamicRules({
        cacheHitMultiplier: 1,
        peakMultiplier: 1,
        peakRules: dynamicRules.peakRules,
      }),
    ).toBe("固定扣点");
  });

  it("按峰谷时段、节假日与缓存命中比例动态计算扣点", () => {
    expect(calculateBillingPoints({ basePoints: 10, rules: dynamicRules, at: PEAK_AT }).points).toBe(20);
    expect(
      calculateBillingPoints({ basePoints: 10, rules: dynamicRules, at: OFF_PEAK_AT }).points,
    ).toBe(10);
    expect(
      calculateBillingPoints({ basePoints: 10, rules: dynamicRules, at: WEEKEND_AT }).points,
    ).toBe(10);
    const holidayRules: BillingDynamicRules = {
      ...dynamicRules,
      peakRules: { ...dynamicRules.peakRules, holidays: ["2026-12-23"] },
    };
    expect(
      calculateBillingPoints({ basePoints: 10, rules: holidayRules, at: PEAK_AT }).points,
    ).toBe(10);

    // 峰时 20 点，缓存命中 80%：20 × (1 - 0.8 × 0.8) = 7.2 → 7
    const settled = settleBillingPoints({
      basePoints: 10,
      rules: dynamicRules,
      at: PEAK_AT,
      usage: halfHitUsage,
      prechargedPoints: 20,
    });
    expect(settled.isPeak).toBe(true);
    expect(settled.cacheHitRatio).toBeCloseTo(0.8, 6);
    expect(settled.points).toBe(7);

    // 预扣向上取整，结算不超过预扣
    const precharge = prechargeBillingPoints(3, dynamicRules, PEAK_AT);
    expect(precharge.points).toBe(6);
    const noUsageSettle = settleBillingPoints({
      basePoints: 10,
      rules: dynamicRules,
      at: PEAK_AT,
      usage: null,
      prechargedPoints: 10,
    });
    expect(noUsageSettle.points).toBe(10);
  });
});

describe("后台接口方法动态规则", () => {
  it("保存后可回读动态倍率与摘要，非法规则拒绝保存", async () => {
    const key = ctx.name("dyn_matrix");
    const row = await insertMethod({ key, points: 10 });
    const item = await updateApiMethod(row.id, {
      dynamicRules: parseBillingDynamicRulesInput(dynamicRules),
    });
    expect(item.dynamicRules.cacheHitMultiplier).toBe(0.2);
    expect(item.dynamicRules.peakMultiplier).toBe(2);
    expect(item.dynamicRules.peakRules.windows).toHaveLength(2);

    const overview = await billingMatrixOverview();
    const found = overview.methods.find((entry) => entry.key === key);
    expect(found?.dynamicRules.peakRules.weekdays).toEqual([1, 2, 3, 4, 5]);
    expect(found?.dynamicSummary).toContain("峰时 ×2");

    expect(() =>
      parseBillingDynamicRulesInput({ cacheHitMultiplier: 2 }),
    ).toThrow("缓存命中倍率");

    const rulesMap = await loadBillingDynamicRules();
    expect(rulesMap.get(key)?.peakMultiplier).toBe(2);
  }, 60_000);
});

describe("扣点售价档位与接口方法毛利总览", () => {
  it("解析、校验售价档位并按分辨率匹配扣点", () => {
    expect(parseBillingPriceTiersInput(undefined)).toEqual({});
    expect(
      parseBillingPriceTiersInput({ "720p": "25", "1080P": 40.4, "480P": 0, "360P": "" }),
    ).toEqual({ "720P": 25, "1080P": 40 });
    expect(parseBillingPriceTiersInput({ "4K": 10, "2k": "12" })).toEqual({ "4K": 10, "2K": 12 });
    expect(() => parseBillingPriceTiersInput({ "8K": 10 })).toThrow("不支持的售价档位");
    expect(() => parseBillingPriceTiersInput({ "720P": -1 })).toThrow("不小于 0");
    expect(() => parseBillingPriceTiersInput("[1]")).toThrow("JSON 对象");

    const tiers = { "720P": 25, "1080P": 40, "2K": 52, "4K": 80 };
    expect(resolveBillingTierPoints(20, tiers, "1080p")).toBe(40);
    expect(resolveBillingTierPoints(20, tiers, "480P")).toBe(20);
    expect(resolveBillingTierPoints(20, tiers, "2k")).toBe(52);
    expect(resolveBillingTierPoints(20, tiers, "2000x1500")).toBe(52);
    expect(resolveBillingTierPoints(20, tiers, "1242x1656")).toBe(40);
    expect(resolveBillingTierPoints(20, tiers, "4096x4096")).toBe(80);
    expect(resolveBillingTierPoints(20, tiers, undefined)).toBe(20);
    expect(summarizeBillingPriceTiers(20, { "4K": 80, "1080P": 40, "720P": 25 })).toBe(
      "基础 20 点 · 720P 25 点 / 1080P 40 点 / 4K 80 点",
    );
    expect(summarizeBillingPriceTiers(20, {})).toBe("单一扣点");
  });

  it("按显式映射规则对使用同一方法的前台应用生效，直接同名计费项不隐式抢占", () => {
    const makeRow = (key: string, points: number, priceTiers: Record<string, number> = {}) =>
      ({
        id: 1,
        key,
        name: key,
        type: "image",
        billingMode: "per_call",
        point: points,
        unit: "次",
        priceTiers,
        priceRules: {},
        dynamicRules: {},
        status: 1,
      }) as unknown as BillingMatrixRow;

    const methodRow = makeRow("image_generate", 15, { "720P": 22 });
    expect(resolveToolBillingRow([methodRow], "image_swap")).toMatchObject({
      points: 15,
      source: "method",
      priceTiers: { "720P": 22 },
    });
    const direct = makeRow("image_swap", 11);
    const stillMapped = resolveToolBillingRow([methodRow, direct], "image_swap");
    expect(stillMapped.points).toBe(15);
    expect(stillMapped.priceTiers).toEqual({ "720P": 22 });
    const viaExplicit = resolveToolBillingRow([methodRow, direct], "image_swap", {
      image_swap: "image_swap",
    });
    expect(viaExplicit.points).toBe(11);
    expect(viaExplicit.priceTiers).toEqual({});
  });

  it("保存接口方法定价回读售价档位，并返回真实收入、成本来源与毛利", async () => {
    const key = ctx.name("tier_matrix");
    const row = await insertMethod({
      key,
      points: 20,
      priceTiers: { "720P": 25, "1080P": 40.4 },
    });
    expect(row.priceTiers).toEqual({ "720P": 25, "1080P": 40 });

    const overview = await billingMatrixOverview();
    const found = overview.methods.find((entry) => entry.key === key);
    expect(found?.priceTiers).toEqual({ "720P": 25, "1080P": 40 });
    expect(found?.priceTierSummary).toBe("基础 20 点 · 720P 25 点 / 1080P 40 点");
    expect(found?.points).toBe(20);
    expect(found?.pointsSource).toBe("method");
    expect(found?.revenueCents).toBe(found?.scenarios[0]?.revenueCents);

    // 选项只保留接口方法
    const methodOptions = overview.options.tools.filter((option) => !option.isLegacy);
    expect(methodOptions.length).toBeGreaterThan(0);
    expect(methodOptions.every((option) => Boolean(option.typeLabel))).toBe(true);
    expect(overview.options.tools.find((option) => option.value === "image_generate")?.isLegacy).toBe(
      false,
    );

    // 每个接口方法的参考情景都需自洽：收入 = 扣点 × 点值，利润 = 收入 - 成本
    expect(overview.methods.length).toBeGreaterThan(0);
    for (const method of overview.methods) {
      expect(method.vendorLabel.length).toBeGreaterThan(0);
      expect(method.scenarios.length).toBeGreaterThan(0);
      expect(method.referenceLabel).toBe(method.scenarios[0]?.label);
      for (const scenario of method.scenarios) {
        expect(scenario.revenueCents).toBe(scenario.points * overview.pointValueCents);
        if (scenario.costConfigured) {
          expect(scenario.profitCents).toBe(scenario.revenueCents - scenario.costCents);
          expect(scenario.marginBp).not.toBeNull();
        } else {
          expect(scenario.marginBp).toBeNull();
        }
      }
    }
    const image = overview.methods.find((method) => method.key === "image_generate");
    expect(image?.channels.length).toBeGreaterThan(0);
    expect(image?.revenueCents).toBe(image?.scenarios[0]?.revenueCents);
    expect(image?.scenarios[0]?.points).toBe(10);
  }, 60_000);
});

describe("同步工具动态预扣与结算", () => {
  it("峰时按倍率预扣，成功后按缓存命中退差且结算幂等", async () => {
    const user = await fundedUser("dyn_tool_ok", 100);
    const billing = resolvedBilling("copy_generate", 10);
    const charge = await chargeTool({
      userId: user.id,
      billing,
      refType: "reverse_task",
      refId: "9001",
      at: PEAK_AT,
    });
    expect(charge?.prechargedPoints).toBe(20);
    expect(charge?.points).toBe(20);
    expect((await findUserById(user.id))?.points).toBe(80);

    const refunded = await settleToolCharge(charge, halfHitUsage);
    expect(refunded).toBe(13);
    expect(charge?.points).toBe(7);
    expect(charge?.settled).toBe(true);
    expect((await findUserById(user.id))?.points).toBe(93);

    expect(await settleToolCharge(charge, halfHitUsage)).toBe(0);

    await linkToolCharge(charge, { refType: "reverse_task", refId: "9001" });
    const logs = await db.select().from(pointLogs).where(inArray(pointLogs.userId, [user.id]));
    const chargeLog = logs.find((log) => log.idempotencyKey === charge?.chargeKey);
    const settleLog = logs.find((log) => log.idempotencyKey === charge?.settleRefundKey);
    expect(chargeLog?.points).toBe(-20);
    expect(chargeLog?.refId).toBe("9001");
    expect(settleLog?.points).toBe(13);
    expect(settleLog?.refType).toBe("reverse_task");
    expect(settleLog?.remark).toContain("缓存命中 80%");
  }, 60_000);

  it("失败全额退回峰时预扣，余额不足返回 402", async () => {
    const user = await fundedUser("dyn_tool_fail", 100);
    const charge = await chargeTool({
      userId: user.id,
      billing: resolvedBilling("vision_analyze", 10),
      at: PEAK_AT,
    });
    expect(charge?.points).toBe(20);
    expect(await refundToolCharge(charge, "上游失败")).toBe(20);
    expect(await refundToolCharge(charge, "上游失败")).toBe(0);
    expect((await findUserById(user.id))?.points).toBe(100);

    const poor = await fundedUser("dyn_tool_poor", 15);
    await expect(
      chargeTool({
        userId: poor.id,
        billing: resolvedBilling("vision_analyze", 10),
        at: PEAK_AT,
      }),
    ).rejects.toMatchObject({ status: 402 });
    expect((await findUserById(poor.id))?.points).toBe(15);
  }, 60_000);
});

describe("Run 步骤动态预扣、结算与退款", () => {
  async function createDynamicRun(points: number) {
    const tool = ctx.name(`dyn_run_${skillSeq}`);
    await insertMatrix({ tool, points, rules: dynamicRules });
    const created = await createSkill({
      slug: ctx.name(`dyn_skill_${skillSeq++}`),
      name: "动态计费测试 Skill",
      createdBy: adminId,
      content: {
        executorType: "atomic",
        billingKey: tool,
        outputSchema: { type: "object", properties: { text: { type: "string" } } },
        userPromptTemplate: "动态计费测试",
      },
    });
    skillIds.push(created.skill.id);
    await publishSkillVersion(created.skill.id, 1, adminId);
    return created;
  }

  it("step 按快照规则峰时预扣，成功后按实际用量差额退款", async () => {
    const skill = await createDynamicRun(10);
    const user = await fundedUser("dyn_run_ok", 50);
    const created = await createSkillRun({
      userId: user.id,
      skillSlug: skill.skill.slug,
      inputs: {},
      idempotencyKey: `dyn-${ctx.suffix}-ok`,
    });
    ctx.trackRunId(created.run.id);
    const step = created.steps[0];
    if (!step) throw new Error("缺少步骤");
    await db
      .update(runSteps)
      .set({ startedAt: PEAK_AT, status: "running" })
      .where(inArray(runSteps.id, [step.id]));

    const charged = await chargeStep(user.id, created.run.id, step.id);
    expect(charged).toBe(20);
    expect((await findUserById(user.id))?.points).toBe(30);
    expect(await chargeStep(user.id, created.run.id, step.id)).toBe(0);

    const refund = await settleStep(user.id, created.run.id, step.id, halfHitUsage);
    expect(refund).toBe(13);
    expect(await settleStep(user.id, created.run.id, step.id, halfHitUsage)).toBe(0);
    expect((await findUserById(user.id))?.points).toBe(43);

    const ledger = await getRunLedger(user.id, created.run.id);
    expect(ledger.map((entry) => entry.entryType)).toEqual(["charge", "refund"]);
    expect(ledger.map((entry) => entry.points)).toEqual([-20, 13]);
    expect(ledger[1]?.remark).toContain("动态扣点");

    const [updated] = await db
      .select()
      .from(runSteps)
      .where(inArray(runSteps.id, [step.id]));
    expect(updated?.chargedPoints).toBe(7);
    expect(updated?.refundedPoints).toBe(0);
  }, 90_000);

  it("step 失败时全额退回峰时预扣", async () => {
    const skill = await createDynamicRun(10);
    const user = await fundedUser("dyn_run_fail", 50);
    const created = await createSkillRun({
      userId: user.id,
      skillSlug: skill.skill.slug,
      inputs: {},
      idempotencyKey: `dyn-${ctx.suffix}-fail`,
    });
    ctx.trackRunId(created.run.id);
    const step = created.steps[0];
    if (!step) throw new Error("缺少步骤");
    await db
      .update(runSteps)
      .set({ startedAt: PEAK_AT, status: "running" })
      .where(inArray(runSteps.id, [step.id]));

    expect(await chargeStep(user.id, created.run.id, step.id)).toBe(20);
    expect(await refundStep(user.id, created.run.id, step.id)).toBe(20);
    expect(await refundStep(user.id, created.run.id, step.id)).toBe(0);
    expect((await findUserById(user.id))?.points).toBe(50);
  }, 90_000);
});

describe("画布节点动态扣点", () => {
  it("按场景规则与 usage 计算扣点", async () => {
    const user = await fundedUser("dyn_workflow", 100);
    // llm_text 场景映射到 copy_generate
    const amount = await chargeWorkflowNode({
      userId: user.id,
      projectId: 1,
      nodeId: 2,
      nodeType: "llm_text",
      nodeTitle: "文本节点",
      points: new Map([["copy_generate", 10]]),
      rules: new Map([["copy_generate", dynamicRules]]),
      at: PEAK_AT,
      usage: halfHitUsage,
    });
    expect(amount).toBe(7);
    expect((await findUserById(user.id))?.points).toBe(93);
  }, 60_000);
});
