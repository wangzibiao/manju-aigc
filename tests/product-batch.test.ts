import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  BATCH_MAX_ITEMS,
  BATCH_RECIPE_META,
  batchPlatformOptions,
  batchProgressPercent,
  batchStatusOf,
  cleanBatchProductIds,
  defaultBatchPlatform,
  normalizeBatchRecipe,
  summarizeBatch,
  type ProductBatchItem,
} from "@/lib/product-batch";
import { db } from "@/server/db";
import { deliverables, products, runs } from "@/server/db/schema";
import { createProduct } from "@/server/products";
import {
  createProductBatch,
  getProductBatch,
  pumpProductBatch,
  retryProductBatchItem,
} from "@/server/production/product-batch";
import { GRAPHIC_PACK_RECIPE } from "@/server/production/graphic-packs";
import { MAIN_IMAGE_SUITE_RECIPE } from "@/server/production/main-images";

import { TestContext } from "./helpers";

const mockState = vi.hoisted(() => ({ failPlan: false }));

vi.mock("@/server/ai", () => ({
  optionalScene: vi.fn(async () => null),
  chatCompletion: vi.fn(),
  parseJsonLoose: vi.fn(() => null),
  generateReverseCopy: vi.fn(),
  analyzeImageWithVision: vi.fn(),
}));

vi.mock("@/server/ecom-visual", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/ecom-visual")>();
  return {
    ...actual,
    buildEcomPlan: vi.fn(async (...args: Parameters<typeof actual.buildEcomPlan>) => {
      if (mockState.failPlan) throw new Error("模拟方案生成失败");
      return actual.buildEcomPlan(...args);
    }),
  };
});

const ctx = new TestContext();
const createdProducts: number[] = [];
let owner: number;
let stranger: number;

beforeAll(async () => {
  const a = await ctx.createUser("batch_owner");
  const b = await ctx.createUser("batch_stranger");
  owner = a.id;
  stranger = b.id;
}, 60_000);

afterAll(async () => {
  if (createdProducts.length) await db.delete(products).where(inArray(products.id, createdProducts));
  await db.delete(runs).where(inArray(runs.userId, [owner, stranger]));
  await ctx.cleanup();
}, 60_000);

async function newProduct(title: string) {
  const row = await createProduct(owner, {
    title,
    category: "服饰",
    brand: "屾哥",
    priceBand: "99-199",
    sellingPoints: ["透气", "冰丝", "防晒", "轻薄"],
    audience: "通勤女性",
    scenes: ["办公室", "周末出行"],
    complianceNote: "不夸大功效",
  });
  createdProducts.push(row.id);
  return row;
}

async function pumpUntilSettled(runId: number, attempts = 8) {
  let batch = (await getProductBatch(owner, runId))!;
  for (let i = 0; i < attempts; i += 1) {
    const pending = batch.items.some(
      (item) => item.status === "queued" || item.status === "running",
    );
    if (!pending) break;
    batch = await pumpProductBatch(owner, runId);
  }
  return batch;
}

function itemOf(
  overrides: Partial<ProductBatchItem> & { status: ProductBatchItem["status"] },
): ProductBatchItem {
  return {
    product_id: 1,
    title: "商品",
    child_run_id: null,
    error: "",
    images_done: 0,
    images_total: 0,
    renders: 0,
    deliverable_type: "",
    deliverable_status: "",
    deliverable_qa: "",
    deliverable_run_id: null,
    update_time: 0,
    ...overrides,
  };
}

describe("批量配方契约", () => {
  it("归一化配方与默认渠道", () => {
    expect(normalizeBatchRecipe(undefined)).toBe("main_images");
    expect(normalizeBatchRecipe("nope")).toBe("main_images");
    expect(normalizeBatchRecipe("detail_pages")).toBe("detail_pages");
    expect(defaultBatchPlatform("main_images")).toBe("taobao");
    expect(defaultBatchPlatform("detail_pages")).toBe("taobao");
    expect(defaultBatchPlatform("graphic_pack")).toBe("xiaohongshu");
  });

  it("图文包只开放小红书/抖音渠道", () => {
    const ids = batchPlatformOptions("graphic_pack").map((option) => option.id);
    expect(ids).toEqual(["xiaohongshu", "douyin_shop"]);
    expect(ids).not.toContain("taobao");
    const mainIds = batchPlatformOptions("main_images").map((option) => option.id);
    expect(mainIds).toContain("taobao");
    expect(mainIds.length).toBeGreaterThan(ids.length);
  });

  it("商品 ID 去重、过滤并截断到上限", () => {
    expect(cleanBatchProductIds([3, "3", 0, -1, "x", 5, 2.9])).toEqual([3, 5, 2]);
    const many = Array.from({ length: BATCH_MAX_ITEMS + 4 }, (_, index) => index + 1);
    expect(cleanBatchProductIds(many)).toHaveLength(BATCH_MAX_ITEMS);
    expect(cleanBatchProductIds("nope")).toEqual([]);
  });

  it("汇总与批次状态推导", () => {
    const items = [
      itemOf({ status: "succeeded", images_done: 5, images_total: 5 }),
      itemOf({ status: "failed", images_done: 2, images_total: 5 }),
      itemOf({ status: "queued" }),
    ];
    const summary = summarizeBatch(items);
    expect(summary).toMatchObject({ total: 3, succeeded: 1, failed: 1, queued: 1, done: 2 });
    expect(batchStatusOf(items)).toBe("running");
    expect(batchStatusOf([itemOf({ status: "queued" }), itemOf({ status: "queued" })])).toBe("queued");
    expect(batchStatusOf([itemOf({ status: "succeeded" })])).toBe("succeeded");
    expect(batchStatusOf([itemOf({ status: "succeeded" }), itemOf({ status: "failed" })])).toBe(
      "failed",
    );
    expect(batchProgressPercent(items[0])).toBe(100);
    expect(batchProgressPercent(items[1])).toBe(40);
    expect(batchProgressPercent(items[2])).toBe(0);
  });
});

describe("批量生产服务", () => {
  it(
    "三类配方校验与商品数量上限",
    async () => {
      const product = await newProduct("批量校验商品");
      await expect(
        createProductBatch(owner, { recipe: "unknown", platform: "taobao", product_ids: [product.id] }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        createProductBatch(owner, {
          recipe: "graphic_pack",
          platform: "taobao",
          product_ids: [product.id],
        }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        createProductBatch(owner, { recipe: "main_images", platform: "taobao", product_ids: [] }),
      ).rejects.toMatchObject({ status: 400 });
      const many = Array.from({ length: BATCH_MAX_ITEMS + 1 }, (_, index) => 900_000 + index);
      await expect(
        createProductBatch(owner, { recipe: "main_images", platform: "taobao", product_ids: many }),
      ).rejects.toMatchObject({ status: 400 });
    },
    120_000,
  );

  it(
    "一次提交多个商品后逐个推进方案",
    async () => {
      const a = await newProduct("批量主图 A");
      const b = await newProduct("批量主图 B");
      const c = await newProduct("批量主图 C");
      const created = await createProductBatch(owner, {
        recipe: "main_images",
        platform: "taobao",
        product_ids: [a.id, b.id, c.id],
        style_note: "清爽通勤风",
      });
      expect(created.status).toBe("queued");
      expect(created.recipe_label).toBe(BATCH_RECIPE_META.main_images.label);
      expect(created.platform_label).toBeTruthy();
      expect(created.style_note).toBe("清爽通勤风");
      expect(created.items.map((item) => item.status)).toEqual(["queued", "queued", "queued"]);

      const settled = await pumpUntilSettled(created.run_id);
      expect(settled.status).toBe("succeeded");
      expect(settled.items.map((item) => item.title)).toEqual([
        "批量主图 A",
        "批量主图 B",
        "批量主图 C",
      ]);
      for (const item of settled.items) {
        expect(item.status).toBe("succeeded");
        expect(item.child_run_id).toBeGreaterThan(0);
        expect(item.images_total).toBeGreaterThan(0);
        expect(item.images_done).toBe(0);
        expect(item.deliverable_type).toBe("");
      }

      const childIds = settled.items.map((item) => item.child_run_id!);
      const childRows = await db.select().from(runs).where(inArray(runs.id, childIds));
      expect(childRows).toHaveLength(3);
      for (const row of childRows) {
        expect(row.recipeKey).toBe(MAIN_IMAGE_SUITE_RECIPE);
        expect(row.productId).not.toBeNull();
      }

      const [childRunId] = childIds;
      await db.insert(deliverables).values({
        userId: owner,
        runId: childRunId,
        type: "image_set",
        channel: "taobao",
        title: "批量主图 A 交付",
        status: "draft",
        qaStatus: "pending",
      });
      const hydrated = (await getProductBatch(owner, created.run_id))!;
      const first = hydrated.items.find((item) => item.child_run_id === childRunId)!;
      expect(first.deliverable_type).toBe("image_set");
      expect(first.deliverable_status).toBe("draft");
      expect(first.deliverable_qa).toBe("pending");
      expect(first.deliverable_run_id).toBe(childRunId);
    },
    180_000,
  );

  it(
    "一次提交 10 个商品逐项推进全部成功",
    async () => {
      const ids: number[] = [];
      for (let i = 0; i < BATCH_MAX_ITEMS; i += 1) {
        const row = await newProduct(`批量上限商品 ${i + 1}`);
        ids.push(row.id);
      }
      const created = await createProductBatch(owner, {
        recipe: "main_images",
        platform: "taobao",
        product_ids: ids,
      });
      expect(created.items).toHaveLength(BATCH_MAX_ITEMS);
      expect(created.items.map((item) => item.product_id)).toEqual(ids);

      const settled = await pumpUntilSettled(created.run_id, BATCH_MAX_ITEMS + 2);
      expect(settled.status).toBe("succeeded");
      expect(settled.items).toHaveLength(BATCH_MAX_ITEMS);
      for (const item of settled.items) {
        expect(item.status).toBe("succeeded");
        expect(item.child_run_id).toBeGreaterThan(0);
        expect(item.images_total).toBeGreaterThan(0);
      }
      expect(new Set(settled.items.map((item) => item.child_run_id)).size).toBe(BATCH_MAX_ITEMS);
    },
    300_000,
  );

  it(
    "图文包配方走小红书方案链路",
    async () => {
      const product = await newProduct("批量图文商品");
      const created = await createProductBatch(owner, {
        recipe: "graphic_pack",
        platform: "xiaohongshu",
        product_ids: [product.id],
      });
      const settled = await pumpUntilSettled(created.run_id, 3);
      expect(settled.status).toBe("succeeded");
      const [item] = settled.items;
      expect(item.child_run_id).toBeGreaterThan(0);
      const [row] = await db.select().from(runs).where(inArray(runs.id, [item.child_run_id!]));
      expect(row?.recipeKey).toBe(GRAPHIC_PACK_RECIPE);
      expect(row?.productId).toBe(product.id);
    },
    120_000,
  );

  it(
    "失败项可单点重跑",
    async () => {
      const product = await newProduct("批量重跑商品");
      const created = await createProductBatch(owner, {
        recipe: "detail_pages",
        platform: "taobao",
        product_ids: [product.id],
      });
      mockState.failPlan = true;
      try {
        const failed = await pumpProductBatch(owner, created.run_id);
        expect(failed.status).toBe("failed");
        expect(failed.items[0].status).toBe("failed");
        expect(failed.items[0].error).toContain("模拟方案生成失败");
        expect(failed.items[0].child_run_id).toBeNull();
      } finally {
        mockState.failPlan = false;
      }

      const retried = await retryProductBatchItem(owner, created.run_id, product.id);
      expect(retried.status).toBe("queued");
      expect(retried.items[0].status).toBe("queued");
      expect(retried.items[0].error).toBe("");

      const settled = await pumpUntilSettled(created.run_id, 3);
      expect(settled.status).toBe("succeeded");
      expect(settled.items[0].child_run_id).toBeGreaterThan(0);
    },
    150_000,
  );

  it(
    "越权读写被拒绝",
    async () => {
      const product = await newProduct("批量越权商品");
      const created = await createProductBatch(owner, {
        recipe: "main_images",
        platform: "taobao",
        product_ids: [product.id],
      });
      expect(await getProductBatch(stranger, created.run_id)).toBeNull();
      await expect(pumpProductBatch(stranger, created.run_id)).rejects.toMatchObject({ status: 404 });
      await expect(
        retryProductBatchItem(stranger, created.run_id, product.id),
      ).rejects.toMatchObject({ status: 404 });
    },
    120_000,
  );
});
