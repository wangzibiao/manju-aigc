import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { inArray } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { db } from "@/server/db";
import { products, runs } from "@/server/db/schema";
import { addProductAsset, createProduct } from "@/server/products";
import {
  generatePersonSwapCandidates,
  getPersonSwapRun,
  planPersonSwap,
  refreshPersonSwap,
  selectPersonSwapCandidate,
} from "@/server/production/person-swap";
import { deleteStoredMedia, uploadRoot } from "@/server/storage";

import { TestContext } from "./helpers";

const mockState = vi.hoisted(() => ({
  vision: null as Record<string, unknown> | null,
  taskId: 940_001,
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
const folders = ["person-swap-test", "product-swap"];
let owner: number;
let stranger: number;
let itemUrl = "";
let baseUrl = "";

beforeAll(async () => {
  owner = (await ctx.createUser("swap_owner")).id;
  stranger = (await ctx.createUser("swap_stranger")).id;
  const file = path.join(uploadRoot(), folders[0]!, `zz-${ctx.suffix}.png`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(
    file,
    await sharp({
      create: { width: 600, height: 800, channels: 3, background: { r: 180, g: 150, b: 140 } },
    })
      .png()
      .toBuffer(),
  );
  itemUrl = `/api/media/${folders[0]}/zz-${ctx.suffix}.png`;
  baseUrl = itemUrl;
}, 60_000);

afterAll(async () => {
  for (const folder of folders) {
    await rm(path.join(uploadRoot(), folder), { recursive: true, force: true }).catch(() => undefined);
  }
  for (const url of [itemUrl, baseUrl]) await deleteStoredMedia(url).catch(() => undefined);
  if (createdProducts.length) await db.delete(products).where(inArray(products.id, createdProducts));
  await db.delete(runs).where(inArray(runs.userId, [owner, stranger]));
  await ctx.cleanup();
}, 60_000);

async function newProduct(title: string, withAssets = true) {
  const row = await createProduct(owner, {
    title,
    category: "服饰",
    brand: "屾哥",
    priceBand: "99-199",
    sellingPoints: ["透气", "冰丝"],
    audience: "通勤女性",
    scenes: ["办公室"],
    complianceNote: "不夸大功效",
  });
  createdProducts.push(row.id);
  if (withAssets) {
    await addProductAsset(owner, row.id, { role: "main", url: itemUrl });
    await addProductAsset(owner, row.id, { role: "model", url: baseUrl });
  }
  return row;
}

const visionPayload = {
  person: { x: 100, y: 80, w: 400, h: 820 },
  garment: { x: 140, y: 220, w: 320, h: 360 },
  note: "保留人物脸部与背景，替换上衣",
  garment_summary: "米白色冰丝开衫，短款",
  scene_summary: "室内自然光下的站姿女性",
};

describe("人物换装服务", () => {
  it("视觉可用时识别区域并生成蒙版预览", async () => {
    mockState.vision = visionPayload;
    const product = await newProduct(`zz_${ctx.suffix}_换装方案`);
    const { run, points } = await planPersonSwap(owner, product.id, {
      mode: "dress",
      pose: "standing",
      item_url: itemUrl,
      base_url: baseUrl,
      note: "换上衣",
    });

    expect(run.mode).toBe("dress");
    expect(run.pose).toBe("standing");
    expect(run.region?.source).toBe("vision");
    expect(run.region?.garment).toMatchObject({ w: 320, h: 360 });
    expect(run.mask_url.startsWith("/api/media/product-swap/")).toBe(true);
    expect(run.steps.find((step) => step.key === "segment")?.status).toBe("succeeded");
    expect(run.steps.find((step) => step.key === "mask")?.status).toBe("succeeded");
    expect(run.prompt).toContain("保留人物的脸部");
    expect(run.prompt).toContain("自然站姿");
    expect(run.prompt).toContain("米白色冰丝开衫");
    expect(points).toBeGreaterThanOrEqual(0);
    expect(run.points_per_image).toBe(points);

    const latest = await getPersonSwapRun(owner, product.id);
    expect(latest?.run_id).toBe(run.run_id);
    await expect(planPersonSwap(stranger, product.id, {})).rejects.toMatchObject({ status: 404 });
    expect(await getPersonSwapRun(stranger, product.id, run.run_id)).toBeNull();
  });

  it("视觉不可用时降级跳过分割与蒙版", async () => {
    mockState.vision = null;
    const product = await newProduct(`zz_${ctx.suffix}_降级换装`);
    const { run } = await planPersonSwap(owner, product.id, {
      mode: "person",
      pose: "walking",
      item_url: itemUrl,
      base_url: baseUrl,
    });
    expect(run.region).toBeNull();
    expect(run.mask_url).toBe("");
    expect(run.steps.find((step) => step.key === "segment")?.status).toBe("skipped");
    expect(run.steps.find((step) => step.key === "mask")?.status).toBe("skipped");
    expect(run.prompt).toContain("只替换同类物品");
    expect(run.prompt).toContain("行走");
  });

  it("没有商品图时拒绝规划", async () => {
    const product = await newProduct(`zz_${ctx.suffix}_无图换装`, false);
    await expect(planPersonSwap(owner, product.id, {})).rejects.toMatchObject({ status: 400 });
  });

  it("生成候选、刷新拼版并可选用的完整链路", async () => {
    mockState.vision = visionPayload;
    const product = await newProduct(`zz_${ctx.suffix}_候选链路`);
    const { run } = await planPersonSwap(owner, product.id, {
      mode: "dress",
      pose: "keep",
      item_url: itemUrl,
      base_url: baseUrl,
    });

    const submitted = await generatePersonSwapCandidates(owner, product.id, {
      run_id: run.run_id,
      count: 2,
    });
    expect(submitted.candidates).toHaveLength(2);
    expect(submitted.candidates.every((item) => item.state === "running")).toBe(true);
    expect(submitted.candidates.map((item) => item.pose).sort()).toEqual(["keep", "standing"]);
    expect(submitted.steps.find((step) => step.key === "repaint")?.status).toBe("running");

    await expect(
      generatePersonSwapCandidates(owner, product.id, { run_id: run.run_id }),
    ).rejects.toMatchObject({ status: 409 });

    mockState.status = { state: "succeeded", assets: [{ url: baseUrl }] };
    const refreshed = await refreshPersonSwap(owner, product.id, run.run_id);
    expect(refreshed.candidates.every((item) => item.state === "succeeded")).toBe(true);
    expect(refreshed.candidates.every((item) => item.url === baseUrl)).toBe(true);
    expect(refreshed.sheet_url.startsWith("/api/media/product-swap/")).toBe(true);
    expect(refreshed.steps.find((step) => step.key === "repaint")?.status).toBe("succeeded");
    expect(refreshed.steps.find((step) => step.key === "fuse")?.status).toBe("succeeded");
    expect(refreshed.steps.find((step) => step.key === "candidates")?.status).toBe("succeeded");

    const selected = await selectPersonSwapCandidate(owner, product.id, {
      run_id: run.run_id,
      task_id: mockState.taskId,
    });
    expect(selected.selected_task_id).toBe(mockState.taskId);

    await expect(
      selectPersonSwapCandidate(owner, product.id, { run_id: run.run_id, task_id: 1 }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      refreshPersonSwap(stranger, product.id, run.run_id),
    ).rejects.toMatchObject({ status: 404 });
  }, 240_000);
});
