import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { inArray } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  buildQaReport,
  specQaCheck,
  summarizeQa,
  visionQaChecks,
} from "@/lib/image-qa";
import { isDetailImageScreen } from "@/lib/product-detail-pages";
import { db } from "@/server/db";
import { products, runs } from "@/server/db/schema";
import { addProductAsset, createProduct } from "@/server/products";
import {
  generateDetailScreen,
  getDetailPage,
  planDetailPage,
  refreshDetailPage,
} from "@/server/production/detail-pages";
import {
  getProductionDeliverable,
  markProductionReady,
  runProductionQa,
  waiveProductionQa,
} from "@/server/production/image-qa";
import {
  generateMainImageShot,
  getMainImageSuite,
  planMainImageSuite,
  refreshMainImageSuite,
  setMainImageShotQa,
} from "@/server/production/main-images";
import { deleteStoredMedia, uploadRoot } from "@/server/storage";

import { TestContext } from "./helpers";

const mockState = vi.hoisted(() => ({
  taskId: 930_001,
  status: { state: "succeeded", assets: [] as { url: string }[] },
  vision: {
    enabled: true,
    payload: null as Record<string, unknown> | null,
  },
  visionContexts: [] as ({ runId?: number | null } | undefined)[],
}));

vi.mock("@/server/ai", () => ({
  optionalScene: vi.fn(
    async (
      scene: string,
      _run: unknown,
      context?: { runId?: number | null },
    ) => {
      if (scene === "vision_analyze") mockState.visionContexts.push(context);
      return scene === "vision_analyze" && mockState.vision.enabled ? mockState.vision.payload : null;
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
const uploadedUrls: string[] = [];
let owner: number;
let stranger: number;

beforeAll(async () => {
  const a = await ctx.createUser("qa_owner");
  const b = await ctx.createUser("qa_stranger");
  owner = a.id;
  stranger = b.id;
}, 60_000);

afterAll(async () => {
  for (const url of uploadedUrls) await deleteStoredMedia(url).catch(() => undefined);
  if (createdProducts.length) await db.delete(products).where(inArray(products.id, createdProducts));
  await db.delete(runs).where(inArray(runs.userId, [owner, stranger]));
  await ctx.cleanup();
}, 60_000);

function passPayload() {
  return {
    consistency: { passed: true, score: 92, issues: [] },
    text: { passed: true, issues: [] },
    person: { present: true, passed: true, issues: [] },
    note: "同款一致，文字清晰",
  };
}

function failPayload() {
  return {
    consistency: { passed: false, score: 35, issues: ["颜色明显偏色"] },
    text: { passed: true, issues: [] },
    person: { present: false, passed: true, issues: [] },
    note: "商品颜色与素材不一致",
  };
}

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
  await addProductAsset(owner, row.id, {
    role: "main",
    url: "https://example.com/qa-reference.jpg",
  });
  return row;
}

let fileSeq = 0;

async function localImage(width: number, height: number): Promise<string> {
  fileSeq += 1;
  const folder = "product-qa-test";
  const name = `qa-${ctx.suffix}-${fileSeq}.png`;
  const file = path.join(uploadRoot(), folder, name);
  await mkdir(path.dirname(file), { recursive: true });
  const buffer = await sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 205, b: 210 } },
  })
    .png()
    .toBuffer();
  await writeFile(file, buffer);
  const url = `/api/media/${folder}/${name}`;
  uploadedUrls.push(url);
  return url;
}

async function generateShot(
  productId: number,
  runId: number,
  shot: { key: string; width: number; height: number },
): Promise<void> {
  mockState.status = { state: "running", assets: [] };
  await generateMainImageShot(owner, productId, { run_id: runId, shot_key: shot.key });
  const url = await localImage(shot.width, shot.height);
  mockState.status = { state: "succeeded", assets: [{ url }] };
  await refreshMainImageSuite(owner, productId, runId);
}

function syntheticPassReport(shot: { width: number; height: number }) {
  return buildQaReport([
    specQaCheck({
      width: shot.width,
      height: shot.height,
      expectedWidth: shot.width,
      expectedHeight: shot.height,
    }),
    ...visionQaChecks(passPayload(), true),
  ]);
}

describe("图片 QA 纯逻辑", () => {
  it("视觉结果映射为一致性/文字/人物三项，无人时人物检查跳过", () => {
    const checks = visionQaChecks(passPayload(), true);
    expect(checks.map((check) => check.id)).toEqual(["consistency", "text", "person"]);
    expect(checks[0].status).toBe("passed");
    expect(checks[0].score).toBe(92);

    const noPerson = visionQaChecks(
      { consistency: { passed: true }, text: { passed: true }, person: { present: false } },
      true,
    );
    expect(noPerson[2].status).toBe("skipped");

    const mismatch = visionQaChecks(failPayload(), true);
    expect(mismatch[0].status).toBe("failed");
  });

  it("未配置视觉模型时只校验规格，不伪造视觉通过", () => {
    const checks = visionQaChecks(null, true);
    expect(checks.every((check) => check.status === "skipped")).toBe(true);

    const report = buildQaReport([
      specQaCheck({ width: 1200, height: 1200, expectedWidth: 1200, expectedHeight: 1200 }),
      ...checks,
    ]);
    expect(report.status).toBe("passed");
    expect(report.note).toContain("已跳过");
  });

  it("规格检查拦截比例偏差与低分辨率", () => {
    expect(
      specQaCheck({ width: 1200, height: 1200, expectedWidth: 1200, expectedHeight: 1200 }).status,
    ).toBe("passed");
    expect(
      specQaCheck({ width: 1200, height: 900, expectedWidth: 1200, expectedHeight: 1200 }).status,
    ).toBe("failed");
    expect(
      specQaCheck({ width: 400, height: 400, expectedWidth: 1200, expectedHeight: 1200 }).status,
    ).toBe("failed");
  });

  it("汇总按未检/失败/豁免优先级归并", () => {
    const passed = buildQaReport([
      specQaCheck({ width: 1200, height: 1200, expectedWidth: 1200, expectedHeight: 1200 }),
    ]);
    expect(summarizeQa([passed]).status).toBe("passed");
    expect(summarizeQa([passed, null]).status).toBe("pending");
    expect(summarizeQa([{ ...passed, status: "failed" }, null]).status).toBe("failed");
    expect(summarizeQa([{ ...passed, status: "waived" }]).status).toBe("waived");
  });
});

describe("图片 QA 服务", () => {
  it("逐张 QA 写入镜头与成品台账，全部通过后才允许确认交付", async () => {
    const product = await newProduct(`zz_${ctx.suffix}_QA主图`);
    const suite = await planMainImageSuite(owner, product.id, { shot_count: 5 });
    for (const shot of suite.shots) await generateShot(product.id, suite.run_id, shot);

    mockState.vision = { enabled: true, payload: passPayload() };
    const first = await runProductionQa(owner, product.id, "main", {
      run_id: suite.run_id,
      key: suite.shots[0].key,
    });
    expect(first.report.status).toBe("passed");
    expect(first.deliverable.qa_status).toBe("pending");
    expect(first.deliverable.type).toBe("image_set");
    expect(mockState.visionContexts.at(-1)?.runId).toBe(suite.run_id);

    const refreshed = await getMainImageSuite(owner, product.id, suite.run_id);
    expect(refreshed?.shots[0].qa?.status).toBe("passed");
    expect(refreshed?.shots[1].qa).toBeNull();

    await expect(markProductionReady(owner, "main", suite.run_id)).rejects.toMatchObject({
      status: 400,
    });

    for (const shot of suite.shots.slice(1)) {
      await setMainImageShotQa(owner, product.id, suite.run_id, shot.key, syntheticPassReport(shot));
    }
    const synced = await runProductionQa(owner, product.id, "main", {
      run_id: suite.run_id,
      key: suite.shots[0].key,
    });
    expect(synced.deliverable.qa_status).toBe("passed");

    const deliverable = await getProductionDeliverable(owner, "main", suite.run_id);
    expect(deliverable?.qa_status).toBe("passed");
    expect(deliverable?.status).toBe("draft");

    const ready = await markProductionReady(owner, "main", suite.run_id);
    expect(ready.status).toBe("ready");

    await expect(
      runProductionQa(stranger, product.id, "main", {
        run_id: suite.run_id,
        key: suite.shots[0].key,
      }),
    ).rejects.toMatchObject({ status: 404 });
  }, 240_000);

  it("QA 失败阻止交付，人工豁免留痕后可交付", async () => {
    const product = await newProduct(`zz_${ctx.suffix}_QA豁免`);
    const suite = await planMainImageSuite(owner, product.id, { shot_count: 5 });
    const shot = suite.shots[0];
    for (const item of suite.shots) await generateShot(product.id, suite.run_id, item);
    for (const item of suite.shots.slice(1)) {
      await setMainImageShotQa(
        owner,
        product.id,
        suite.run_id,
        item.key,
        syntheticPassReport(item),
      );
    }

    mockState.vision = { enabled: true, payload: passPayload() };
    const baseline = await runProductionQa(owner, product.id, "main", {
      run_id: suite.run_id,
      key: shot.key,
    });
    expect(baseline.deliverable.qa_status).toBe("passed");

    mockState.vision = { enabled: true, payload: failPayload() };
    const failed = await runProductionQa(owner, product.id, "main", {
      run_id: suite.run_id,
      key: shot.key,
    });
    expect(failed.report.status).toBe("failed");
    expect(failed.report.checks.find((check) => check.id === "consistency")?.note).toContain(
      "偏色",
    );
    expect(failed.deliverable.qa_status).toBe("failed");

    await expect(markProductionReady(owner, "main", suite.run_id)).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      waiveProductionQa(owner, product.id, "main", {
        run_id: suite.run_id,
        key: shot.key,
        reason: "  ",
      }),
    ).rejects.toMatchObject({ status: 400 });

    const waived = await waiveProductionQa(owner, product.id, "main", {
      run_id: suite.run_id,
      key: shot.key,
      reason: "主图颜色偏差经人工确认可接受",
    });
    expect(waived.report.status).toBe("waived");
    expect(waived.report.waiver?.user_id).toBe(owner);
    expect(waived.report.waiver?.reason).toContain("人工确认");

    const refreshed = await getMainImageSuite(owner, product.id, suite.run_id);
    expect(refreshed?.shots[0].qa?.status).toBe("waived");
    expect(refreshed?.shots[0].qa?.waiver?.reason).toContain("人工确认");

    const deliverable = await getProductionDeliverable(owner, "main", suite.run_id);
    expect(deliverable?.qa_status).toBe("waived");

    const ready = await markProductionReady(owner, "main", suite.run_id);
    expect(ready.status).toBe("ready");
  }, 240_000);

  it("详情页图片屏逐屏 QA，模板文字屏拒绝质检", async () => {
    const product = await newProduct(`zz_${ctx.suffix}_QA详情`);
    const page = await planDetailPage(owner, product.id, { screen_count: 6 });
    const imageScreen = page.screens.find((screen) => isDetailImageScreen(screen));
    expect(imageScreen).toBeTruthy();

    mockState.status = { state: "running", assets: [] };
    await generateDetailScreen(owner, product.id, {
      run_id: page.run_id,
      screen_key: imageScreen!.key,
    });
    const url = await localImage(imageScreen!.width, imageScreen!.height);
    mockState.status = { state: "succeeded", assets: [{ url }] };
    await refreshDetailPage(owner, product.id, page.run_id);

    mockState.vision = { enabled: true, payload: passPayload() };
    const result = await runProductionQa(owner, product.id, "detail", {
      run_id: page.run_id,
      key: imageScreen!.key,
    });
    expect(result.report.status).toBe("passed");
    expect(result.deliverable.type).toBe("detail_page");
    expect(result.deliverable.qa_status).toBe("pending");
    expect(mockState.visionContexts.at(-1)?.runId).toBe(page.run_id);

    const refreshed = await getDetailPage(owner, product.id, page.run_id);
    expect(refreshed?.screens.find((screen) => screen.key === imageScreen!.key)?.qa?.status).toBe(
      "passed",
    );

    const textScreen = page.screens.find((screen) => !isDetailImageScreen(screen));
    await expect(
      runProductionQa(owner, product.id, "detail", {
        run_id: page.run_id,
        key: textScreen!.key,
      }),
    ).rejects.toMatchObject({ status: 400 });
  });
});
