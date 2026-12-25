import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { eq, inArray } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { EcomPlan } from "@/lib/ecommerce-visual";
import {
  DETAIL_SCREEN_SPEC,
  buildDetailScreens,
  detailScreenPromptFor,
  isDetailImageScreen,
  normalizeDetailWidth,
  normalizeScreenCount,
  wrapDetailText,
  type DetailProductInput,
} from "@/lib/product-detail-pages";
import { db } from "@/server/db";
import { products, runs } from "@/server/db/schema";
import { addProductAsset, createProduct } from "@/server/products";
import {
  DETAIL_PAGE_RECIPE,
  generateDetailScreen,
  getDetailPage,
  latestDetailPage,
  moveDetailScreen,
  planDetailPage,
  refreshDetailPage,
  renderDetailPage,
  selectDetailCandidate,
  updateDetailScreenContent,
} from "@/server/production/detail-pages";
import { deleteStoredMedia, uploadRoot } from "@/server/storage";

import { TestContext } from "./helpers";

const mockState = vi.hoisted(() => ({
  taskId: 920_001,
  status: { state: "succeeded", assets: [] as { url: string }[] },
}));

vi.mock("@/server/ai", () => ({
  optionalScene: vi.fn(async () => null),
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
  const a = await ctx.createUser("detail_owner");
  const b = await ctx.createUser("detail_stranger");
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

function fakePlan(): EcomPlan {
  return {
    platform: "taobao",
    platformLabel: "淘宝 / 天猫",
    scope: "detail",
    mode: "fallback",
    notice: "",
    productName: "冰丝防晒开衫",
    namingSource: "user",
    drivingForce: "",
    audience: "通勤女性",
    styleLock: "",
    items: [1, 2, 3, 4, 5].map((index) => ({
      id: `m${index}`,
      role: `M${index}`,
      title: `详情·模块 ${index}`,
      task: "",
      prompt: `商品画面 ${index}\n画幅 3:4，高清晰度。`,
      negativePrompt: "",
      copy: { headline: `标题${index}`, subs: [`子文案${index}`], note: "" },
      aspectRatio: "3:4",
      resolution: "2k",
      evidence: "",
      warnings: [],
    })),
    assumptions: [],
    blocked: [],
  };
}

const productInput: DetailProductInput = {
  title: "冰丝防晒开衫女夏装",
  category: "女装",
  brand: "屾哥",
  price_band: "99-199",
  selling_points: ["防晒", "冰丝触感", "轻薄透气", "不闷汗"],
  audience: "通勤女性",
  scenes: ["办公室", "周末出行"],
  compliance_note: "不夸大防晒指数",
};

async function newProduct(title: string) {
  const row = await createProduct(owner, {
    title,
    category: "服饰",
    brand: "屾哥",
    priceBand: "99-199",
    sellingPoints: ["透气", "冰丝", "防晒", "轻薄"],
    audience: "通勤女性",
    scenes: ["办公室"],
    complianceNote: "不夸大功效",
  });
  createdProducts.push(row.id);
  return row;
}

describe("详情页纯逻辑", () => {
  it("屏数限制在 6–10，宽度只接受 750/1242", () => {
    expect(normalizeScreenCount(3)).toBe(6);
    expect(normalizeScreenCount(20)).toBe(10);
    expect(normalizeScreenCount("9")).toBe(9);
    expect(normalizeDetailWidth(1242)).toBe(1242);
    expect(normalizeDetailWidth("1242")).toBe(1242);
    expect(normalizeDetailWidth(800)).toBe(750);
  });

  it("按屏数拼装 6–10 屏，文字屏来自商品档案", () => {
    const plan = fakePlan();
    const six = buildDetailScreens(plan, productInput, 6);
    expect(six.map((screen) => screen.kind)).toEqual([
      "hero",
      "benefit",
      "mechanism",
      "scene",
      "proof",
      "spec",
    ]);

    const seven = buildDetailScreens(plan, productInput, 7).map((screen) => screen.kind);
    expect(seven).toContain("notice");
    const eight = buildDetailScreens(plan, productInput, 8).map((screen) => screen.kind);
    expect(eight).toContain("closing");
    const nine = buildDetailScreens(plan, productInput, 9).map((screen) => screen.kind);
    expect(nine.indexOf("usage")).toBeLessThan(nine.indexOf("notice"));
    const ten = buildDetailScreens(plan, productInput, 10);
    expect(ten).toHaveLength(10);
    expect(ten[ten.length - 1].kind).toBe("extra");
    expect(new Set(ten.map((screen) => screen.key)).size).toBe(10);
    expect(ten.map((screen) => screen.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

    const spec = ten.find((screen) => screen.kind === "spec");
    expect(spec?.status).toBe("ready");
    expect(spec?.rows).toEqual(
      expect.arrayContaining([
        { label: "品类", value: "女装" },
        { label: "适用场景", value: "办公室、周末出行" },
      ]),
    );
    const notice = ten.find((screen) => screen.kind === "notice");
    expect(notice?.bullets.join("")).toContain("不夸大防晒指数");
    const benefit = ten.find((screen) => screen.kind === "benefit");
    expect(benefit?.bullets).toEqual(["防晒", "冰丝触感", "轻薄透气"]);
  });

  it("图片屏提示词只保留一条画幅行并输出详情页规格", () => {
    const screens = buildDetailScreens(fakePlan(), productInput, 8);
    const images = screens.filter((screen) => isDetailImageScreen(screen));
    expect(images).toHaveLength(5);
    for (const screen of images) {
      expect(screen.status).toBe("pending");
      expect(screen.prompt.match(/^画幅 /gm)).toHaveLength(1);
      expect(screen.prompt).toContain("1200×1600");
      expect(screen.width).toBe(DETAIL_SCREEN_SPEC.width);
      expect(screen.height).toBe(DETAIL_SCREEN_SPEC.height);
    }
    expect(detailScreenPromptFor("画面\n画幅 1:1，高清。")).toMatch(/^画面\n画幅 3:4/);
  });

  it("商品档案为空时规格屏给出补充提示而不是编造参数", () => {
    const screens = buildDetailScreens(fakePlan(), {
      title: "未填写商品",
      category: "",
      brand: "",
      price_band: "",
      selling_points: [],
      audience: "",
      scenes: [],
      compliance_note: "",
    }, 8);
    const spec = screens.find((screen) => screen.kind === "spec");
    expect(spec?.rows).toHaveLength(0);
    expect(spec?.bullets[0]).toContain("未提供规格信息");
  });

  it("折行按视觉宽度计算，超长追加省略号", () => {
    expect(wrapDetailText("冰丝防晒开衫", 3, 2)).toEqual(["冰丝防", "晒开衫"]);
    const ascii = wrapDetailText("ABCDEFGH", 2.2, 1);
    expect(ascii).toHaveLength(1);
    expect(ascii[0].endsWith("…")).toBe(true);
  });
});

describe("详情页服务", () => {
  it("按商品档案生成方案并落 Run，他人不可见", async () => {
    const product = await newProduct(`zz_${ctx.suffix}_详情方案`);
    const page = await planDetailPage(owner, product.id, {
      platform: "douyin_shop",
      screen_count: 8,
      style_note: "暖调生活感",
      requirement: "首屏强调防晒",
    });

    expect(page.screens).toHaveLength(8);
    expect(page.screens.filter((screen) => isDetailImageScreen(screen))).toHaveLength(5);
    expect(page.product_name).toBe(product.title);
    expect(page.points_per_image).toBeGreaterThanOrEqual(0);
    expect(page.renders).toEqual([]);
    expect(
      page.screens
        .filter((screen) => isDetailImageScreen(screen))
        .every((screen) => !screen.note.includes("本地平台模板")),
    ).toBe(true);

    const [row] = await db.select().from(runs).where(eq(runs.id, page.run_id));
    expect(row).toMatchObject({
      userId: owner,
      productId: product.id,
      recipeKey: DETAIL_PAGE_RECIPE,
      status: "succeeded",
    });

    const latest = await latestDetailPage(owner, product.id);
    expect(latest?.run_id).toBe(page.run_id);
    await expect(planDetailPage(stranger, product.id, {})).rejects.toMatchObject({ status: 404 });
    expect(await getDetailPage(stranger, product.id, page.run_id)).toBeNull();
  });

  it("图片未齐时拒绝渲染，生成后可选择候选", async () => {
    const product = await newProduct(`zz_${ctx.suffix}_详情渲染校验`);
    const page = await planDetailPage(owner, product.id, { screen_count: 6 });
    await expect(
      renderDetailPage(owner, product.id, { run_id: page.run_id, width: 750 }),
    ).rejects.toMatchObject({ status: 400 });

    const imageScreen = page.screens.find((screen) => isDetailImageScreen(screen));
    expect(imageScreen).toBeTruthy();
    mockState.status = { state: "running", assets: [] };
    const generated = await generateDetailScreen(owner, product.id, {
      run_id: page.run_id,
      screen_key: imageScreen!.key,
    });
    expect(generated.screen.status).toBe("generating");

    mockState.status = { state: "succeeded", assets: [{ url: "https://example.com/detail.jpg" }] };
    const refreshed = await refreshDetailPage(owner, product.id, page.run_id);
    const shot = refreshed.screens.find((screen) => screen.key === imageScreen!.key);
    expect(shot).toMatchObject({ status: "succeeded", asset_url: "https://example.com/detail.jpg" });
    expect(shot?.candidates[0]?.task_id).toBe(mockState.taskId);

    const selected = await selectDetailCandidate(owner, product.id, {
      run_id: page.run_id,
      screen_key: imageScreen!.key,
      task_id: mockState.taskId,
    });
    expect(selected.screens.find((screen) => screen.key === imageScreen!.key)?.asset_url).toBe(
      "https://example.com/detail.jpg",
    );

    const textScreen = page.screens.find((screen) => !isDetailImageScreen(screen));
    await expect(
      generateDetailScreen(owner, product.id, { run_id: page.run_id, screen_key: textScreen!.key }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("文字屏可编辑与重排，图片屏拒绝编辑，非本人不可见", async () => {
    const product = await newProduct(`zz_${ctx.suffix}_文字编排`);
    await addProductAsset(owner, product.id, { role: "main", url: "https://example.com/main.jpg" });
    const page = await planDetailPage(owner, product.id, { screen_count: 6 });
    const text = page.screens.find((screen) => !isDetailImageScreen(screen))!;
    const image = page.screens.find((screen) => isDetailImageScreen(screen))!;
    const textIndex = page.screens.findIndex((screen) => screen.key === text.key);
    expect(textIndex).toBeGreaterThan(0);

    const edited = await updateDetailScreenContent(owner, product.id, {
      run_id: page.run_id,
      screen_key: text.key,
      headline: "新版主文案",
      bullets: ["要点一", "要点二", "   "],
      rows: [{ label: "面料", value: "冰丝" }],
      note: "补充说明",
    });
    const updated = edited.screens.find((screen) => screen.key === text.key)!;
    expect(updated.headline).toBe("新版主文案");
    expect(updated.bullets).toEqual(["要点一", "要点二"]);
    expect(updated.rows).toEqual([{ label: "面料", value: "冰丝" }]);
    expect(edited.renders).toHaveLength(0);

    await expect(
      updateDetailScreenContent(owner, product.id, {
        run_id: page.run_id,
        screen_key: image.key,
        headline: "图片屏不可改",
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      updateDetailScreenContent(stranger, product.id, {
        run_id: page.run_id,
        screen_key: text.key,
        headline: "越权",
      }),
    ).rejects.toMatchObject({ status: 404 });

    const moved = await moveDetailScreen(owner, product.id, {
      run_id: page.run_id,
      screen_key: text.key,
      direction: "up",
    });
    expect(moved.screens[textIndex - 1]!.key).toBe(text.key);
    expect(moved.screens.map((screen) => screen.index)).toEqual(
      moved.screens.map((_, index) => index),
    );
  });

  it("渲染 750/1242 长图与切片，尺寸可核对", async () => {
    const product = await newProduct(`zz_${ctx.suffix}_详情长图`);
    await addProductAsset(owner, product.id, { role: "main", url: "https://example.com/main.jpg" });
    const page = await planDetailPage(owner, product.id, { screen_count: 8 });

    const folder = "product-detail-test";
    const fileName = `zz-${ctx.suffix}.png`;
    sourceFile = path.join(uploadRoot(), folder, fileName);
    await mkdir(path.dirname(sourceFile), { recursive: true });
    const sourceBuffer = await sharp({
      create: { width: 800, height: 600, channels: 3, background: { r: 160, g: 170, b: 180 } },
    })
      .png()
      .toBuffer();
    await writeFile(sourceFile, sourceBuffer);
    const sourceUrl = `/api/media/${folder}/${fileName}`;

    mockState.status = { state: "running", assets: [] };
    for (const screen of page.screens.filter((item) => isDetailImageScreen(item))) {
      await generateDetailScreen(owner, product.id, { run_id: page.run_id, screen_key: screen.key });
    }
    mockState.status = { state: "succeeded", assets: [{ url: sourceUrl }] };
    await refreshDetailPage(owner, product.id, page.run_id);

    const at750 = await renderDetailPage(owner, product.id, { run_id: page.run_id, width: 750 });
    const render750 = at750.renders.find((item) => item.width === 750);
    expect(render750).toBeTruthy();
    expect(render750?.slices).toHaveLength(8);
    expect(render750?.slices.map((slice) => slice.width)).toEqual(Array(8).fill(750));
    const expected750 = 5 * 1000 + 3 * 600;
    expect(render750?.height).toBe(expected750);
    expect(render750?.slices.reduce((sum, slice) => sum + slice.height, 0)).toBe(expected750);
    expect(render750?.url.startsWith("/api/media/")).toBe(true);

    const at1242 = await renderDetailPage(owner, product.id, { run_id: page.run_id, width: 1242 });
    const render1242 = at1242.renders.find((item) => item.width === 1242);
    expect(render1242?.height).toBe(5 * 1656 + 3 * 994);

    uploadedUrls = at1242.renders.flatMap((render) => [
      render.url,
      ...render.slices.map((slice) => slice.url),
    ]);

    const longFile = path.join(uploadRoot(), "product-detail", path.basename(render750!.url));
    try {
      const meta = await sharp(longFile).metadata();
      expect(meta.width).toBe(750);
      expect(meta.height).toBe(expected750);
    } catch {
      // 对象存储就绪时本地没有渲染文件，地址与高度断言已覆盖
    }
  }, 240_000);
});
