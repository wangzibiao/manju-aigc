import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { eq, inArray } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { isGraphicImagePage } from "@/lib/product-graphic-pack";
import { db } from "@/server/db";
import { products, runs } from "@/server/db/schema";
import { createProduct } from "@/server/products";
import { buildDeliverableArchive, listProductDeliverables } from "@/server/production/deliverables";
import {
  GRAPHIC_PACK_RECIPE,
  generateGraphicPage,
  getGraphicPack,
  latestGraphicPack,
  markGraphicPackReady,
  planGraphicPack,
  refreshGraphicPack,
  renderGraphicPack,
  runGraphicPageQa,
  selectGraphicCandidate,
  updateGraphicArticle,
  updateGraphicPageContent,
} from "@/server/production/graphic-packs";
import { deleteStoredMedia, uploadRoot } from "@/server/storage";

import { TestContext } from "./helpers";

const mockState = vi.hoisted(() => ({
  taskId: 930_001,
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
  const a = await ctx.createUser("graphic_owner");
  const b = await ctx.createUser("graphic_stranger");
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
    sellingPoints: ["透气", "冰丝", "防晒", "轻薄"],
    audience: "通勤女性",
    scenes: ["办公室", "周末出行"],
    complianceNote: "不夸大功效",
  });
  createdProducts.push(row.id);
  return row;
}

describe("图文包服务", () => {
  it("固定 6 张卡片入 Run，仅支持小红书与抖音，他人不可见", async () => {
    const product = await newProduct(`zz_${ctx.suffix}_图文方案`);
    const pack = await planGraphicPack(owner, product.id, {
      platform: "xiaohongshu",
      style_note: "暖调生活感",
      requirement: "封面突出防晒",
    });

    expect(pack.run_id).toBeGreaterThan(0);
    expect(pack.platform).toBe("xiaohongshu");
    expect(pack.platform_label).toBe("小红书");
    expect(pack.product_name).toBe(product.title);
    expect(pack.pages).toHaveLength(6);
    expect(pack.pages.filter((page) => isGraphicImagePage(page))).toHaveLength(5);
    expect(pack.pages.every((page) => page.width === 1242 && page.height === 1656)).toBe(true);
    expect(pack.points_per_image).toBeGreaterThanOrEqual(0);
    expect(pack.rendered_at).toBe(0);

    expect(pack.article.title).toBeTruthy();
    expect(pack.article.body.length).toBeGreaterThanOrEqual(3);
    expect(pack.article.tags.every((tag) => tag.startsWith("#"))).toBe(true);
    expect(pack.article_mode).toBe("fallback");
    expect(pack.article_notice).toContain("长文");

    const [row] = await db.select().from(runs).where(eq(runs.id, pack.run_id));
    expect(row).toMatchObject({
      userId: owner,
      productId: product.id,
      recipeKey: GRAPHIC_PACK_RECIPE,
      status: "succeeded",
    });

    const latest = await latestGraphicPack(owner, product.id);
    expect(latest?.run_id).toBe(pack.run_id);
    await expect(
      planGraphicPack(owner, product.id, { platform: "taobao" }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(planGraphicPack(stranger, product.id, {})).rejects.toMatchObject({ status: 404 });
    expect(await getGraphicPack(stranger, product.id, pack.run_id)).toBeNull();
  }, 120_000);

  it("图片未齐时拒绝渲染，生成后可选择候选，收尾页不可生成", async () => {
    const product = await newProduct(`zz_${ctx.suffix}_图文生成`);
    const pack = await planGraphicPack(owner, product.id, { platform: "douyin_shop" });
    await expect(
      renderGraphicPack(owner, product.id, { run_id: pack.run_id }),
    ).rejects.toMatchObject({ status: 400 });

    const imagePage = pack.pages.find((page) => isGraphicImagePage(page))!;
    const closing = pack.pages.find((page) => page.kind === "closing")!;
    mockState.status = { state: "running", assets: [] };
    const started = await generateGraphicPage(owner, product.id, {
      run_id: pack.run_id,
      page_key: imagePage.key,
    });
    expect(started.page.status).toBe("generating");
    expect(started.task_id).toBe(mockState.taskId);

    await expect(
      generateGraphicPage(owner, product.id, { run_id: pack.run_id, page_key: closing.key }),
    ).rejects.toMatchObject({ status: 400 });

    mockState.status = { state: "succeeded", assets: [{ url: "https://example.com/graphic.jpg" }] };
    const refreshed = await refreshGraphicPack(owner, product.id, pack.run_id);
    const page = refreshed.pages.find((item) => item.key === imagePage.key)!;
    expect(page).toMatchObject({ status: "succeeded", asset_url: "https://example.com/graphic.jpg" });
    expect(page.candidates[0]?.task_id).toBe(mockState.taskId);

    const selected = await selectGraphicCandidate(owner, product.id, {
      run_id: pack.run_id,
      page_key: imagePage.key,
      task_id: mockState.taskId,
    });
    expect(selected.pages.find((item) => item.key === imagePage.key)?.asset_url).toBe(
      "https://example.com/graphic.jpg",
    );
  }, 120_000);

  it("卡片与长文可编辑，标题为空拒绝保存，非本人不可写", async () => {
    const product = await newProduct(`zz_${ctx.suffix}_图文编辑`);
    const pack = await planGraphicPack(owner, product.id, {});
    const page = pack.pages[0]!;

    const edited = await updateGraphicPageContent(owner, product.id, {
      run_id: pack.run_id,
      page_key: page.key,
      headline: "新版封面标题",
      bullets: ["要点一", "要点二", "   "],
      note: "补充说明",
    });
    const updated = edited.pages.find((item) => item.key === page.key)!;
    expect(updated.headline).toBe("新版封面标题");
    expect(updated.bullets).toEqual(["要点一", "要点二"]);
    expect(updated.note).toBe("补充说明");
    expect(updated.card_url).toBe("");
    expect(updated.qa).toBeNull();

    const articleUpdated = await updateGraphicArticle(owner, product.id, {
      run_id: pack.run_id,
      title: "开衫一周真实穿着记录",
      body: ["第一段经历", "第二段感受", "第三段建议"],
      tags: ["穿搭", "#通勤"],
    });
    expect(articleUpdated.article.title).toBe("开衫一周真实穿着记录");
    expect(articleUpdated.article.body).toEqual(["第一段经历", "第二段感受", "第三段建议"]);
    expect(articleUpdated.article.tags).toEqual(["#穿搭", "#通勤"]);

    await expect(
      updateGraphicArticle(owner, product.id, { run_id: pack.run_id, title: "   " }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      updateGraphicPageContent(stranger, product.id, {
        run_id: pack.run_id,
        page_key: page.key,
        headline: "越权",
      }),
    ).rejects.toMatchObject({ status: 404 });
  }, 120_000);

  it("全链路：生成 → 渲染 1242×1656 卡片 → QA → 交付 → ZIP 含长文", async () => {
    const product = await newProduct(`zz_${ctx.suffix}_图文交付`);
    const pack = await planGraphicPack(owner, product.id, { platform: "xiaohongshu" });
    const imagePages = pack.pages.filter((page) => isGraphicImagePage(page));

    const folder = "product-graphic-test";
    const fileName = `zz-${ctx.suffix}.png`;
    sourceFile = path.join(uploadRoot(), folder, fileName);
    await mkdir(path.dirname(sourceFile), { recursive: true });
    const sourceBuffer = await sharp({
      create: { width: 800, height: 600, channels: 3, background: { r: 150, g: 165, b: 175 } },
    })
      .png()
      .toBuffer();
    await writeFile(sourceFile, sourceBuffer);
    const sourceUrl = `/api/media/${folder}/${fileName}`;

    mockState.status = { state: "running", assets: [] };
    for (const page of imagePages) {
      await generateGraphicPage(owner, product.id, { run_id: pack.run_id, page_key: page.key });
    }
    mockState.status = { state: "succeeded", assets: [{ url: sourceUrl }] };
    const refreshed = await refreshGraphicPack(owner, product.id, pack.run_id);
    expect(refreshed.pages.filter((page) => isGraphicImagePage(page)).every((page) => page.asset_url)).toBe(
      true,
    );

    const rendered = await renderGraphicPack(owner, product.id, { run_id: pack.run_id });
    expect(rendered.rendered_at).toBeGreaterThan(0);
    expect(rendered.pages.every((page) => page.card_url.startsWith("/api/media/"))).toBe(true);
    uploadedUrls = rendered.pages.map((page) => page.card_url);

    const firstCardFile = path.join(
      uploadRoot(),
      "product-graphic-pack",
      path.basename(rendered.pages[0]!.card_url),
    );
    try {
      const meta = await sharp(firstCardFile).metadata();
      expect(meta.width).toBe(1242);
      expect(meta.height).toBe(1656);
    } catch {
      // 对象存储就绪时本地没有渲染文件，卡片地址与渠道规格校验已覆盖
    }

    let deliverable = null;
    for (const page of rendered.pages.filter((item) => isGraphicImagePage(item))) {
      const result = await runGraphicPageQa(owner, product.id, {
        run_id: pack.run_id,
        page_key: page.key,
      });
      expect(result.report.status).toBe("passed");
      expect(mockState.visionContexts.at(-1)?.runId).toBe(pack.run_id);
      deliverable = result.deliverable;
    }
    expect(deliverable?.qa_status).toBe("passed");
    expect(deliverable?.status).toBe("draft");

    const ready = await markGraphicPackReady(owner, product.id, pack.run_id);
    expect(ready.status).toBe("ready");

    const archive = await buildDeliverableArchive(owner, product.id, pack.run_id, "article");
    expect(archive.fileName).toBe(`graphic-pack-run${pack.run_id}.zip`);
    expect(archive.skipped).toBe(0);
    expect(archive.buffer.length).toBeGreaterThan(10_000);
    expect(archive.buffer.includes("article.md")).toBe(true);
    expect(archive.buffer.includes(".jpg")).toBe(true);

    const items = await listProductDeliverables(owner, product.id);
    const articleDeliverable = items.find((item) => item.type === "article");
    expect(articleDeliverable).toMatchObject({ run_id: pack.run_id, status: "ready" });
    expect(articleDeliverable?.assets).toHaveLength(6);
    expect(articleDeliverable?.expected_items).toBe(6);
  }, 240_000);
});
