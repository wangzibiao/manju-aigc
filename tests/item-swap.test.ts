import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { inArray } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { db } from "@/server/db";
import { createGeneration } from "@/server/creations";
import { products, runs } from "@/server/db/schema";
import { addProductAsset, createProduct } from "@/server/products";
import {
  generateItemSwapCandidates,
  getItemSwapRun,
  planItemSwap,
  refreshItemSwap,
  selectItemSwapCandidate,
} from "@/server/production/item-swap";
import { deleteStoredMedia, uploadRoot } from "@/server/storage";

import { TestContext } from "./helpers";

const mockState = vi.hoisted(() => ({
  vision: null as Record<string, unknown> | null,
  taskId: 950_001,
  status: { state: "running", assets: [] as { url: string }[] },
}));

vi.mock("@/server/ai", () => ({
  optionalScene: vi.fn(async () => mockState.vision),
  chatCompletion: vi.fn(),
  parseJsonLoose: vi.fn(() => null),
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
const folder = "item-swap-test";
const storedUrls: string[] = [];
let owner: number;
let stranger: number;
let itemUrl = "";
let sceneUrl = "";

async function writePng(name: string, color: { r: number; g: number; b: number }) {
  const file = path.join(uploadRoot(), folder, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(
    file,
    await sharp({ create: { width: 600, height: 800, channels: 3, background: color } })
      .png()
      .toBuffer(),
  );
  return `/api/media/${folder}/${name}`;
}

beforeAll(async () => {
  owner = (await ctx.createUser("item_swap_owner")).id;
  stranger = (await ctx.createUser("item_swap_stranger")).id;
  itemUrl = await writePng(`zz-${ctx.suffix}-item.png`, { r: 200, g: 120, b: 90 });
  sceneUrl = await writePng(`zz-${ctx.suffix}-scene.png`, { r: 120, g: 160, b: 200 });
}, 60_000);

afterAll(async () => {
  for (const url of storedUrls) await deleteStoredMedia(url).catch(() => undefined);
  await rm(path.join(uploadRoot(), folder), { recursive: true, force: true }).catch(() => undefined);
  if (createdProducts.length) await db.delete(products).where(inArray(products.id, createdProducts));
  await db.delete(runs).where(inArray(runs.userId, [owner, stranger]));
  await ctx.cleanup();
}, 60_000);

async function newProduct(title: string, withAssets = true) {
  const row = await createProduct(owner, {
    title,
    category: "家居",
    brand: "屾哥",
    priceBand: "99-199",
    sellingPoints: ["耐用", "简约"],
    audience: "年轻家庭",
    scenes: ["客厅"],
    complianceNote: "不夸大材质",
  });
  createdProducts.push(row.id);
  if (withAssets) {
    await addProductAsset(owner, row.id, { role: "main", url: itemUrl });
    await addProductAsset(owner, row.id, { role: "scene", url: sceneUrl });
  }
  return row;
}

const visionPayload = {
  item: { x: 120, y: 300, w: 360, h: 380 },
  scene: { x: 40, y: 80, w: 920, h: 860 },
  note: "商品在桌面中央，光源从左前方",
  item_summary: "米色陶瓷马克杯，磨砂釉面",
  scene_summary: "木质桌面与浅色墙面，左侧窗光",
};

describe("商品/场景替换服务", () => {
  it("商品替换：识别区域、生成蒙版并拼装提示词", async () => {
    mockState.vision = visionPayload;
    const product = await newProduct(`zz_${ctx.suffix}_商品替换`);
    const { run, points } = await planItemSwap(owner, product.id, {
      mode: "item",
      item_url: itemUrl,
      scene_url: sceneUrl,
      note: "保留桌面",
    });

    expect(run.mode).toBe("item");
    expect(run.region?.source).toBe("vision");
    expect(run.region?.item).toMatchObject({ w: 360, h: 380 });
    expect(run.mask_url.startsWith("/api/media/product-swap/")).toBe(true);
    storedUrls.push(run.mask_url);
    expect(run.steps.find((step) => step.key === "recognize")?.status).toBe("succeeded");
    expect(run.steps.find((step) => step.key === "mask")?.status).toBe("succeeded");
    expect(run.prompt).toContain("只替换同类物品");
    expect(run.prompt).toContain("米色陶瓷马克杯");
    expect(run.prompt).toContain("左侧窗光");
    expect(points).toBeGreaterThanOrEqual(0);
    expect(run.points_per_image).toBe(points);

    const latest = await getItemSwapRun(owner, product.id);
    expect(latest?.run_id).toBe(run.run_id);
    await expect(planItemSwap(stranger, product.id, {})).rejects.toMatchObject({ status: 404 });
    expect(await getItemSwapRun(stranger, product.id, run.run_id)).toBeNull();
  });

  it("场景替换：无视觉时降级跳过识别与蒙版", async () => {
    mockState.vision = null;
    const product = await newProduct(`zz_${ctx.suffix}_场景替换`);
    const { run } = await planItemSwap(owner, product.id, {
      mode: "scene",
      item_url: itemUrl,
      scene_url: sceneUrl,
    });
    expect(run.mode).toBe("scene");
    expect(run.region).toBeNull();
    expect(run.mask_url).toBe("");
    expect(run.steps.find((step) => step.key === "recognize")?.status).toBe("skipped");
    expect(run.steps.find((step) => step.key === "mask")?.status).toBe("skipped");
    expect(run.prompt).toContain("放入参考场景");
    expect(run.prompt).toContain("光源方向");
  });

  it("缺少商品图或商品图与场景图相同时拒绝规划", async () => {
    const product = await newProduct(`zz_${ctx.suffix}_缺图替换`, false);
    await expect(planItemSwap(owner, product.id, {})).rejects.toMatchObject({ status: 400 });

    const same = await newProduct(`zz_${ctx.suffix}_同图替换`);
    await expect(
      planItemSwap(owner, same.id, { item_url: itemUrl, scene_url: itemUrl }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("生成候选、拼版对比并可选用的完整链路", async () => {
    mockState.vision = visionPayload;
    const product = await newProduct(`zz_${ctx.suffix}_替换链路`);
    const { run } = await planItemSwap(owner, product.id, {
      mode: "item",
      item_url: itemUrl,
      scene_url: sceneUrl,
    });

    const submitted = await generateItemSwapCandidates(owner, product.id, {
      run_id: run.run_id,
      count: 2,
    });
    expect(submitted.candidates).toHaveLength(2);
    expect(submitted.candidates.every((item) => item.state === "running")).toBe(true);
    expect(submitted.steps.find((step) => step.key === "repaint")?.status).toBe("running");
    const billing = vi.mocked(createGeneration).mock.calls.at(-1)?.[1]?.billing;
    expect(billing?.pricing?.priceTiers).toMatchObject({ "2K": 12 });
    expect(billing?.usage?.resolution).toBe("2k");
    expect(billing?.points).toBe(12);

    await expect(
      generateItemSwapCandidates(owner, product.id, { run_id: run.run_id }),
    ).rejects.toMatchObject({ status: 409 });

    mockState.status = { state: "succeeded", assets: [{ url: sceneUrl }] };
    const refreshed = await refreshItemSwap(owner, product.id, run.run_id);
    expect(refreshed.candidates.every((item) => item.state === "succeeded")).toBe(true);
    expect(refreshed.candidates.every((item) => item.url === sceneUrl)).toBe(true);
    expect(refreshed.sheet_url.startsWith("/api/media/product-swap/")).toBe(true);
    storedUrls.push(refreshed.sheet_url);
    expect(refreshed.steps.find((step) => step.key === "repaint")?.status).toBe("succeeded");
    expect(refreshed.steps.find((step) => step.key === "blend")?.status).toBe("succeeded");

    const selected = await selectItemSwapCandidate(owner, product.id, {
      run_id: run.run_id,
      task_id: mockState.taskId,
    });
    expect(selected.selected_task_id).toBe(mockState.taskId);

    await expect(
      selectItemSwapCandidate(owner, product.id, { run_id: run.run_id, task_id: 1 }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(refreshItemSwap(stranger, product.id, run.run_id)).rejects.toMatchObject({
      status: 404,
    });
  }, 240_000);
});
