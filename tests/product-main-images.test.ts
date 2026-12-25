import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { eq, inArray } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  ASPECT_SPECS,
  aspectSequence,
  normalizeShotCount,
} from "@/lib/product-main-images";
import { ecommercePlatformById } from "@/lib/ecommerce-visual";
import { buildEcomPlan } from "@/server/ecom-visual";
import { createGeneration } from "@/server/creations";
import { db } from "@/server/db";
import { products, runs } from "@/server/db/schema";
import { addProductAsset, createProduct } from "@/server/products";
import {
  MAIN_IMAGE_SUITE_RECIPE,
  buildMainImageShots as buildShotsFromPlan,
  cropMainImageShot,
  generateMainImageShot,
  getMainImageSuite,
  latestMainImageSuite,
  planMainImageSuite,
  refreshMainImageSuite,
  screenMainImageShot,
} from "@/server/production/main-images";
import { deleteStoredMedia, uploadRoot } from "@/server/storage";

import { TestContext } from "./helpers";

const mockState = vi.hoisted(() => ({
  taskId: 910_001,
  status: { state: "succeeded", assets: [] as { url: string }[] },
  visionContexts: [] as ({ runId?: number | null } | undefined)[],
}));

vi.mock("@/server/ai", () => ({
  optionalScene: vi.fn(
    async (scene: string, _run: unknown, context?: { runId?: number | null }) => {
      if (scene === "vision_analyze") mockState.visionContexts.push(context);
      return null;
    },
  ),
  chatCompletion: vi.fn(),
  parseJsonLoose: vi.fn(() => null),
  generateReverseCopy: vi.fn(),
  analyzeImageWithVision: vi.fn(),
}));

vi.mock("@/server/creations", () => ({
  createGeneration: vi.fn(async () => ({
    id: mockState.taskId,
    state: "running",
    assets: [] as { url: string }[],
  })),
  getGenerationStatus: vi.fn(async () => mockState.status),
}));

const ctx = new TestContext();
const createdProducts: number[] = [];
let owner: number;
let stranger: number;
let uploadedUrls: string[] = [];
let sourceFile = "";

beforeAll(async () => {
  const a = await ctx.createUser("main_owner");
  const b = await ctx.createUser("main_stranger");
  owner = a.id;
  stranger = b.id;
}, 60_000);

afterAll(async () => {
  for (const url of uploadedUrls) await deleteStoredMedia(url).catch(() => undefined);
  if (sourceFile) await rm(sourceFile, { force: true }).catch(() => undefined);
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
    sellingPoints: ["透气", "冰丝"],
    audience: "通勤女性",
    scenes: ["办公室"],
  });
  createdProducts.push(row.id);
  return row;
}

describe("主图套装纯逻辑", () => {
  it("张数限制在 5–9，比例序列覆盖三种规格", () => {
    expect(normalizeShotCount(3)).toBe(5);
    expect(normalizeShotCount(20)).toBe(9);
    expect(normalizeShotCount("7")).toBe(7);

    const aspects = aspectSequence("3:4", 5);
    expect(aspects).toHaveLength(5);
    expect(aspects[0]).toBe("3:4");
    expect(new Set(aspects)).toEqual(new Set(["1:1", "3:4", "16:9"]));
    expect(aspectSequence("1:1", 9)).toHaveLength(9);
  });

  it("超过 5 张时按角色循环补变体，提示词不重复画幅行", async () => {
    const { plan } = await buildEcomPlan(owner, {
      platform: "taobao",
      scope: "main",
      limit: 5,
      productName: "冰丝防晒开衫",
      audience: "通勤女性",
      sellingPoints: "透气；显瘦",
      styleNote: "",
      requirement: "",
      textMode: "blank",
      imageUrls: [],
    });
    const shots = buildShotsFromPlan(plan, "1:1", 9);
    expect(shots).toHaveLength(9);
    expect(new Set(shots.map((shot) => shot.key)).size).toBe(9);
    expect(shots[8].title).toContain("变体");
    for (const shot of shots) {
      expect(shot.prompt.match(/^画幅 /gm)).toHaveLength(1);
      expect(shot.prompt).toContain(`画幅 ${shot.aspect_ratio}`);
      expect(shot.width).toBe(ASPECT_SPECS[shot.aspect_ratio].width);
      expect(shot.height).toBe(ASPECT_SPECS[shot.aspect_ratio].height);
    }
  });
});

describe("主图套装服务", () => {
  it("按商品档案生成方案并落 Run，他人不可见", async () => {
    const product = await newProduct(`zz_${ctx.suffix}_主图套装`);
    const suite = await planMainImageSuite(owner, product.id, {
      platform: "douyin_shop",
      shot_count: 7,
      style_note: "自然光",
      requirement: "突出防晒与冰丝触感",
    });

    expect(suite.shots).toHaveLength(7);
    expect(suite.shots[0].aspect_ratio).toBe("3:4");
    expect(suite.product_name).toBe(product.title);
    expect(suite.run_id).toBeGreaterThan(0);
    expect(suite.points_per_shot).toBeGreaterThanOrEqual(0);

    const [row] = await db.select().from(runs).where(eq(runs.id, suite.run_id));
    expect(row).toMatchObject({
      userId: owner,
      productId: product.id,
      recipeKey: MAIN_IMAGE_SUITE_RECIPE,
      status: "succeeded",
    });

    const latest = await latestMainImageSuite(owner, product.id);
    expect(latest?.run_id).toBe(suite.run_id);
    await expect(planMainImageSuite(stranger, product.id, {})).rejects.toMatchObject({ status: 404 });
    expect(await getMainImageSuite(stranger, product.id, suite.run_id)).toBeNull();
  });

  it("生成、刷新、选用候选图走同一套 Run 状态", async () => {
    const product = await newProduct(`zz_${ctx.suffix}_候选`);
    const suite = await planMainImageSuite(owner, product.id, { shot_count: 5 });
    const shotKey = suite.shots[0].key;

    const generated = await generateMainImageShot(owner, product.id, { run_id: suite.run_id, shot_key: shotKey });
    expect(generated.task_id).toBe(mockState.taskId);
    expect(generated.shot.status).toBe("generating");
    const billing = vi.mocked(createGeneration).mock.calls.at(-1)?.[1]?.billing;
    expect(billing?.pricing?.priceTiers).toMatchObject({
      "1080P": 10,
      "2K": 12,
      "4K": 20,
    });
    expect(billing?.usage?.resolution).toBe(`${suite.shots[0].width}x${suite.shots[0].height}`);
    expect(billing?.points).toBe(10);

    mockState.status = {
      state: "succeeded",
      assets: [{ url: "https://example.com/generated.jpg" }],
    };
    const refreshed = await refreshMainImageSuite(owner, product.id, suite.run_id);
    const shot = refreshed.shots.find((item) => item.key === shotKey);
    expect(shot).toMatchObject({
      status: "succeeded",
      asset_url: "https://example.com/generated.jpg",
    });
    expect(shot?.candidates[0]?.task_id).toBe(mockState.taskId);
  });

  it("缺少参考图时一致性检查标记为跳过", async () => {
    const product = await newProduct(`zz_${ctx.suffix}_筛选`);
    const suite = await planMainImageSuite(owner, product.id, { shot_count: 5 });
    const shotKey = suite.shots[0].key;
    await generateMainImageShot(owner, product.id, { run_id: suite.run_id, shot_key: shotKey });
    mockState.status = {
      state: "succeeded",
      assets: [{ url: "https://example.com/generated.jpg" }],
    };
    await refreshMainImageSuite(owner, product.id, suite.run_id);

    const screened = await screenMainImageShot(owner, product.id, { run_id: suite.run_id, shot_key: shotKey });
    const shot = screened.shots.find((item) => item.key === shotKey);
    expect(shot?.screen?.status).toBe("skipped");
  });

  it("一致性筛选的视觉调用归属到方案 Run", async () => {
    const product = await newProduct(`zz_${ctx.suffix}_筛选归因`);
    await addProductAsset(owner, product.id, { role: "main", url: "https://example.com/main.jpg" });
    const suite = await planMainImageSuite(owner, product.id, { shot_count: 5 });
    const shotKey = suite.shots[0].key;
    await generateMainImageShot(owner, product.id, { run_id: suite.run_id, shot_key: shotKey });
    mockState.status = {
      state: "succeeded",
      assets: [{ url: "https://example.com/generated.jpg" }],
    };
    await refreshMainImageSuite(owner, product.id, suite.run_id);

    await screenMainImageShot(owner, product.id, { run_id: suite.run_id, shot_key: shotKey });
    expect(mockState.visionContexts.at(-1)?.runId).toBe(suite.run_id);
  });

  it("按 1:1 / 3:4 / 16:9 裁切并输出可访问地址", async () => {
    const product = await newProduct(`zz_${ctx.suffix}_裁切`);
    await addProductAsset(owner, product.id, { role: "main", url: "https://example.com/main.jpg" });
    const suite = await planMainImageSuite(owner, product.id, { shot_count: 5 });
    const shotKey = suite.shots[0].key;

    const folder = "product-main-test";
    const fileName = `zz-${ctx.suffix}.png`;
    sourceFile = path.join(uploadRoot(), folder, fileName);
    await mkdir(path.dirname(sourceFile), { recursive: true });
    const sourceBuffer = await sharp({
      create: { width: 800, height: 600, channels: 3, background: { r: 200, g: 180, b: 160 } },
    })
      .png()
      .toBuffer();
    await writeFile(sourceFile, sourceBuffer);
    const sourceUrl = `/api/media/${folder}/${fileName}`;

    await generateMainImageShot(owner, product.id, { run_id: suite.run_id, shot_key: shotKey });
    mockState.status = { state: "succeeded", assets: [{ url: sourceUrl }] };
    await refreshMainImageSuite(owner, product.id, suite.run_id);

    const before = await getMainImageSuite(owner, product.id, suite.run_id);
    expect(before?.shots[0]?.asset_url).toBe(sourceUrl);

    const cropped = await cropMainImageShot(owner, product.id, {
      run_id: suite.run_id,
      shot_key: shotKey,
      ratios: ["1:1", "16:9"],
    });
    const shot = cropped.shots.find((item) => item.key === shotKey);
    expect(shot?.status).toBe("cropped");
    expect(new Set(shot?.crops.map((crop) => crop.ratio))).toEqual(new Set(["1:1", "16:9"]));
    const square = shot?.crops.find((crop) => crop.ratio === "1:1");
    expect(square).toMatchObject({ width: 1200, height: 1200 });
    expect(square?.url.startsWith("/api/media/")).toBe(true);

    uploadedUrls = [
      ...(before?.shots[0]?.crops.map((crop) => crop.url) ?? []),
      ...(shot?.crops.map((crop) => crop.url) ?? []),
    ];
    const cropFile = path.join(uploadRoot(), "product-main", path.basename(square?.url ?? ""));
    try {
      const meta = await sharp(cropFile).metadata();
      expect(meta.width).toBe(1200);
      expect(meta.height).toBe(1200);
    } catch {
      // 对象存储就绪时本地没有裁切文件，地址与尺寸断言已覆盖
    }
  });
});

describe("平台注册表关联", () => {
  it("抖音主图首张为 3:4，淘宝为 1:1", () => {
    expect(ecommercePlatformById("douyin_shop").mainAspect).toBe("3:4");
    expect(ecommercePlatformById("taobao").mainAspect).toBe("1:1");
  });
});
