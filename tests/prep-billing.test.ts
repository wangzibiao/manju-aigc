import { desc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as mainPlanPost } from "@/app/api/front/products/[id]/main-images/plan/route";
import { POST as itemSwapPlanPost } from "@/app/api/front/products/[id]/item-swap/plan/route";
import type { SceneUsage } from "@/server/ai-ledger";
import { recordBillingUsage } from "@/server/billing-usage";
import { db } from "@/server/db";
import { pointLogs, productAssets, products } from "@/server/db/schema";
import { runWithPrepBilling } from "@/server/prep-billing";
import { addProductAsset, createProduct } from "@/server/products";
import { adjustUserPoints, findUserById, issueUserSession } from "@/server/user-store";

import { TestContext } from "./helpers";

const mockState = vi.hoisted(() => ({
  mode: "plan_ok" as "plan_ok" | "vision_ok" | "fallback" | "error",
  ecomData: {
    product_name: "冰丝防晒开衫",
    driving_force: "通勤防晒与冰丝凉感",
    style_lock: { composition: "商品居中，顶部留白", negative_constraints: "不要文字" },
    cards: [
      {
        role: "KV1",
        title: "商品识别",
        image_prompt: "Studio shot of a lightweight sun protection cardigan on a warm beige background",
        negative_prompt: "logo, extra item, text",
      },
    ],
  },
  visionData: {
    item: { x: 120, y: 300, w: 360, h: 380 },
    scene: { x: 40, y: 80, w: 920, h: 860 },
    note: "商品在画面中央，光源从左前方",
    item_summary: "米色针织开衫",
    scene_summary: "浅色棚拍背景",
  },
}));

vi.mock("@/server/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/ai")>();
  return {
    ...actual,
    optionalScene: vi.fn(
      async (
        scene: string,
        run: (config: Record<string, unknown>, report: (usage: SceneUsage) => void) => Promise<unknown>,
      ) => {
        const { recordBillingUsage: record } = await import("@/server/billing-usage");
        if (scene === "vision_analyze") {
          if (mockState.mode !== "vision_ok") return null;
          const usage: SceneUsage = {
            at: new Date(),
            inputTokens: 0,
            outputTokens: 0,
            cacheHitTokens: 0,
            cacheMissTokens: 0,
          };
          const result = await run({}, (patch) => Object.assign(usage, patch));
          record(usage);
          return result;
        }
        if (scene === "copy_generate") {
          if (mockState.mode === "fallback") return null;
          if (mockState.mode === "error") throw new Error("模拟上游失败");
          const usage: SceneUsage = {
            at: new Date(),
            inputTokens: 0,
            outputTokens: 0,
            cacheHitTokens: 0,
            cacheMissTokens: 0,
          };
          const result = await run({}, (patch) => Object.assign(usage, patch));
          record(usage);
          return result;
        }
        return null;
      },
    ),
    chatCompletion: vi.fn(
      async (
        _config: unknown,
        _messages: unknown,
        options?: { onUsage?: (usage: SceneUsage) => void },
      ) => {
        if (mockState.mode === "vision_ok") {
          options?.onUsage?.({ inputTokens: 1000, outputTokens: 1000 });
          return JSON.stringify(mockState.visionData);
        }
        options?.onUsage?.({ inputTokens: 2000, outputTokens: 500 });
        return JSON.stringify(mockState.ecomData);
      },
    ),
    generateReverseCopy: vi.fn(
      async (
        _config: unknown,
        _input: unknown,
        onUsage?: (usage: SceneUsage) => void,
      ) => {
        onUsage?.({ inputTokens: 2000, outputTokens: 500 });
        return { raw: JSON.stringify(mockState.ecomData), data: mockState.ecomData };
      },
    ),
    analyzeImageWithVision: vi.fn(),
  };
});

vi.mock("@/server/production/swap-media", () => ({
  buildRegionMask: vi.fn(async (input: { name: string }) => `/api/media/product-swap/${input.name}`),
  buildContactSheet: vi.fn(async (input: { name: string }) => `/api/media/product-swap/${input.name}`),
}));

const ctx = new TestContext();
const createdProducts: number[] = [];

async function createActor(label: string, points: number) {
  const user = await ctx.createUser(label);
  if (points > 0) {
    await adjustUserPoints({ userId: user.id, points, scene: "test_topup", remark: "准备步骤测试预置点数" });
  }
  const token = await issueUserSession(user.id);
  return { userId: user.id, token };
}

async function balanceOf(userId: number): Promise<number> {
  return (await findUserById(userId))?.points ?? 0;
}

async function logsOf(userId: number) {
  return db
    .select()
    .from(pointLogs)
    .where(eq(pointLogs.userId, userId))
    .orderBy(desc(pointLogs.id));
}

function postRequest(token: string, body: unknown): Request {
  return new Request("http://local/api/front/products", {
    method: "POST",
    headers: { "content-type": "application/json", "x-user-token": token },
    body: JSON.stringify(body),
  });
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T04:00:00Z"));
}, 60_000);

beforeEach(() => {
  mockState.mode = "plan_ok";
});

afterAll(async () => {
  vi.useRealTimers();
  if (createdProducts.length) {
    await db.delete(productAssets).where(inArray(productAssets.productId, createdProducts));
    await db.delete(products).where(inArray(products.id, createdProducts));
  }
  await ctx.cleanup();
}, 60_000);

describe("runWithPrepBilling 预扣与结算", () => {
  it("文案方案按 Token 用量结算退差并回填业务关联", async () => {
    const actor = await createActor("prep_plan_tokens", 100);
    const { result, charge } = await runWithPrepBilling(
      {
        userId: actor.userId,
        tool: "ecom_plan",
        remark: "主图方案 · 准备步骤",
        link: () => ({ refType: "run", refId: "9001" }),
      },
      async () => {
        recordBillingUsage({ inputTokens: 2000, outputTokens: 500 });
        return { mode: "skill", run_id: 9001 };
      },
    );

    expect(result.run_id).toBe(9001);
    expect(charge?.points).toBe(8);
    expect(await balanceOf(actor.userId)).toBe(92);

    const logs = await logsOf(actor.userId);
    const chargeLog = logs.find((log) => log.entryType === "charge");
    const refundLog = logs.find((log) => log.entryType === "refund");
    expect(chargeLog).toMatchObject({
      scene: "ai:copy_generate",
      points: -10,
      refType: "run",
      refId: "9001",
    });
    expect(refundLog).toMatchObject({
      scene: "ai_refund:copy_generate",
      points: 2,
      refType: "run",
      refId: "9001",
    });
    expect(refundLog?.remark).toContain("动态扣点");
    expect(refundLog?.remark).toContain("基础 8 点");
    expect(refundLog?.remark).toContain("预扣 10 → 实扣 8");
  }, 60_000);

  it("视觉识别按 Token 与缓存命中倍率结算退差", async () => {
    const actor = await createActor("prep_vision_tokens", 100);
    const { charge } = await runWithPrepBilling(
      {
        userId: actor.userId,
        tool: "vision_analyze",
        remark: "物品替换 · 准备识别",
      },
      async () => {
        recordBillingUsage({ inputTokens: 1000, outputTokens: 1000 });
        return { ok: true };
      },
    );
    expect(charge?.points).toBe(4);
    expect(await balanceOf(actor.userId)).toBe(96);

    const cached = await createActor("prep_vision_cache", 100);
    const { charge: cacheCharge } = await runWithPrepBilling(
      {
        userId: cached.userId,
        tool: "vision_analyze",
        remark: "物品替换 · 准备识别",
      },
      async () => {
        recordBillingUsage({
          inputTokens: 1000,
          outputTokens: 0,
          cacheHitTokens: 800,
          cacheMissTokens: 200,
        });
        return { ok: true };
      },
    );
    expect(cacheCharge?.points).toBe(1);
    expect(await balanceOf(cached.userId)).toBe(99);
    const cacheLogs = await logsOf(cached.userId);
    const cacheRefund = cacheLogs.find((log) => log.entryType === "refund");
    expect(cacheRefund?.points).toBe(9);
    expect(cacheRefund?.remark).toContain("缓存命中 80%");
    expect(cacheRefund?.remark).toContain("×0.32");
  }, 60_000);

  it("没有成功模型调用时全额退款", async () => {
    const actor = await createActor("prep_no_call", 100);
    const { charge } = await runWithPrepBilling(
      {
        userId: actor.userId,
        tool: "vision_analyze",
        remark: "主图 · 一致性筛选",
      },
      async () => ({ skipped: true }),
    );
    expect(charge?.refunded).toBe(true);
    expect(await balanceOf(actor.userId)).toBe(100);
    const logs = await logsOf(actor.userId);
    const refund = logs.find((log) => log.entryType === "refund");
    expect(refund).toMatchObject({
      scene: "ai_refund:vision_analyze",
      points: 10,
      balance: 100,
    });
    expect(refund?.remark).toContain("未产生模型调用");
  }, 60_000);

  it("结果回退本地模板时全额退款，异常时退款并抛出", async () => {
    const fallbackActor = await createActor("prep_fallback", 100);
    const { charge } = await runWithPrepBilling(
      {
        userId: fallbackActor.userId,
        tool: "ecom_plan",
        remark: "主图方案 · 准备步骤",
        refundIf: (result) => result.mode === "fallback",
      },
      async () => {
        recordBillingUsage({ inputTokens: 2000, outputTokens: 500 });
        return { mode: "fallback" };
      },
    );
    expect(charge?.refunded).toBe(true);
    expect(await balanceOf(fallbackActor.userId)).toBe(100);
    const fallbackRefund = (await logsOf(fallbackActor.userId)).find(
      (log) => log.entryType === "refund",
    );
    expect(fallbackRefund?.remark).toContain("模型未生效，已回退本地模板");

    const errorActor = await createActor("prep_error", 100);
    await expect(
      runWithPrepBilling(
        {
          userId: errorActor.userId,
          tool: "vision_analyze",
          remark: "主图 · 自动质检",
        },
        async () => {
          recordBillingUsage({ inputTokens: 1000, outputTokens: 1000 });
          throw new Error("模拟准备失败");
        },
      ),
    ).rejects.toThrow("模拟准备失败");
    expect(await balanceOf(errorActor.userId)).toBe(100);
    const errorRefund = (await logsOf(errorActor.userId)).find(
      (log) => log.entryType === "refund",
    );
    expect(errorRefund?.remark).toContain("模拟准备失败");
  }, 60_000);

  it("余额不足返回 402 且不执行准备逻辑", async () => {
    const actor = await createActor("prep_poor", 0);
    let executed = false;
    await expect(
      runWithPrepBilling({ userId: actor.userId, tool: "vision_analyze" }, async () => {
        executed = true;
        return { ok: true };
      }),
    ).rejects.toMatchObject({ status: 402 });
    expect(executed).toBe(false);
    expect(await balanceOf(actor.userId)).toBe(0);
    expect(await logsOf(actor.userId)).toHaveLength(0);
  }, 60_000);
});

describe("生产线准备步骤路由级计费", () => {
  async function makeProduct(userId: number, title: string, withAssets = false) {
    const product = await createProduct(userId, {
      title,
      category: "服饰",
      brand: "屾哥",
      priceBand: "99-199",
      sellingPoints: ["透气", "冰丝"],
      audience: "通勤女性",
      scenes: ["办公室"],
    });
    createdProducts.push(product.id);
    if (withAssets) {
      await addProductAsset(userId, product.id, { role: "main", url: "https://example.com/item.png" });
      await addProductAsset(userId, product.id, { role: "scene", url: "https://example.com/scene.png" });
    }
    return product;
  }

  it("主图方案成功时按 Token 结算并把流水关联到方案 Run", async () => {
    const actor = await createActor("prep_route_plan", 100);
    const product = await makeProduct(actor.userId, `zz_${ctx.suffix}_方案`);
    mockState.mode = "plan_ok";

    const response = await mainPlanPost(
      postRequest(actor.token, { platform: "douyin_shop", shot_count: 5 }),
      { params: Promise.resolve({ id: String(product.id) }) },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      code: number;
      data: { run_id: number; mode: string; shots: unknown[] };
    };
    expect(body.code).toBe(0);
    expect(body.data.mode).toBe("skill");
    expect(body.data.run_id).toBeGreaterThan(0);
    expect(body.data.shots).toHaveLength(5);
    expect(await balanceOf(actor.userId)).toBe(92);

    const logs = await logsOf(actor.userId);
    const chargeLog = logs.find((log) => log.entryType === "charge");
    const refundLog = logs.find((log) => log.entryType === "refund");
    expect(chargeLog).toMatchObject({
      scene: "ai:copy_generate",
      points: -10,
      refType: "run",
      refId: String(body.data.run_id),
      remark: "主图方案 · 准备步骤",
    });
    expect(refundLog).toMatchObject({
      scene: "ai_refund:copy_generate",
      points: 2,
      refType: "run",
      refId: String(body.data.run_id),
    });
  }, 90_000);

  it("主图方案回退本地模板时全额退款", async () => {
    const actor = await createActor("prep_route_fallback", 100);
    const product = await makeProduct(actor.userId, `zz_${ctx.suffix}_回退`);
    mockState.mode = "fallback";

    const response = await mainPlanPost(
      postRequest(actor.token, { platform: "douyin_shop", shot_count: 5 }),
      { params: Promise.resolve({ id: String(product.id) }) },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { run_id: number; mode: string } };
    expect(body.data.mode).toBe("fallback");
    expect(await balanceOf(actor.userId)).toBe(100);

    const logs = await logsOf(actor.userId);
    const chargeLog = logs.find((log) => log.entryType === "charge");
    const refundLog = logs.find((log) => log.entryType === "refund");
    expect(chargeLog).toMatchObject({ scene: "ai:copy_generate", points: -10 });
    expect(refundLog).toMatchObject({
      scene: "ai_refund:copy_generate",
      points: 10,
      refType: "run",
      refId: String(body.data.run_id),
    });
    expect(refundLog?.remark).toContain("模型未生效，已回退本地模板");
  }, 90_000);

  it("物品替换准备识别按视觉 Token 结算并关联 Run", async () => {
    const actor = await createActor("prep_route_vision", 100);
    const product = await makeProduct(actor.userId, `zz_${ctx.suffix}_识别`, true);
    mockState.mode = "vision_ok";

    const response = await itemSwapPlanPost(
      postRequest(actor.token, { mode: "item" }),
      { params: Promise.resolve({ id: String(product.id) }) },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      code: number;
      data: { run: { run_id: number; region: { source: string } | null }; points: number };
    };
    expect(body.code).toBe(0);
    expect(body.data.run.region?.source).toBe("vision");
    expect(await balanceOf(actor.userId)).toBe(96);

    const logs = await logsOf(actor.userId);
    const chargeLog = logs.find((log) => log.entryType === "charge");
    const refundLog = logs.find((log) => log.entryType === "refund");
    expect(chargeLog).toMatchObject({
      scene: "ai:vision_analyze",
      points: -10,
      refType: "run",
      refId: String(body.data.run.run_id),
      remark: "物品替换 · 准备识别",
    });
    expect(refundLog).toMatchObject({
      scene: "ai_refund:vision_analyze",
      points: 6,
      refType: "run",
      refId: String(body.data.run.run_id),
    });
    expect(refundLog?.remark).toContain("基础 4 点");
  }, 90_000);
});
