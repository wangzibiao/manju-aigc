import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { inArray } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createZip } from "@/lib/zip";
import { db } from "@/server/db";
import { products, runs } from "@/server/db/schema";
import { addProductAsset, createProduct } from "@/server/products";
import {
  buildDeliverableArchive,
  listProductDeliverables,
} from "@/server/production/deliverables";
import { markProductionReady, runProductionQa } from "@/server/production/image-qa";
import {
  generateMainImageShot,
  planMainImageSuite,
  refreshMainImageSuite,
} from "@/server/production/main-images";
import { deleteStoredMedia, uploadRoot } from "@/server/storage";

import { TestContext } from "./helpers";

const mockState = vi.hoisted(() => ({
  taskId: 940_001,
  status: { state: "running", assets: [] as { url: string }[] },
  vision: {
    enabled: true,
    payload: null as Record<string, unknown> | null,
  },
}));

vi.mock("@/server/ai", () => ({
  optionalScene: vi.fn(async (scene: string) =>
    scene === "vision_analyze" && mockState.vision.enabled ? mockState.vision.payload : null,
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

type ZipFile = { name: string; data: Buffer };

function readZip(buffer: Buffer): ZipFile[] {
  const eocd = buffer.length - 22;
  expect(buffer.readUInt32LE(eocd)).toBe(0x06054b50);
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const files: ZipFile[] = [];
  for (let index = 0; index < count; index += 1) {
    expect(buffer.readUInt32LE(offset)).toBe(0x02014b50);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    expect(buffer.readUInt32LE(localOffset)).toBe(0x04034b50);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const size = buffer.readUInt32LE(localOffset + 18);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    files.push({ name, data: buffer.subarray(dataStart, dataStart + size) });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

describe("ZIP 打包纯逻辑", () => {
  it("生成可解析的 store 压缩包，中文文件名与内容完整保留", () => {
    const a = Buffer.from("hello zip");
    const b = Buffer.from("中文内容", "utf8");
    const zip = createZip([
      { name: "a.png", data: a },
      { name: "详情/第二张.txt", data: b },
    ]);
    const files = readZip(zip);
    expect(files.map((file) => file.name)).toEqual(["a.png", "详情/第二张.txt"]);
    expect(files[0]!.data.equals(a)).toBe(true);
    expect(files[1]!.data.equals(b)).toBe(true);
  });
});

const ctx = new TestContext();
const createdProducts: number[] = [];
const uploadedUrls: string[] = [];
let owner: number;
let stranger: number;

beforeAll(async () => {
  const a = await ctx.createUser("dlv_owner");
  const b = await ctx.createUser("dlv_stranger");
  owner = a.id;
  stranger = b.id;
}, 60_000);

afterAll(async () => {
  for (const url of uploadedUrls) await deleteStoredMedia(url).catch(() => undefined);
  if (createdProducts.length) await db.delete(products).where(inArray(products.id, createdProducts));
  await db.delete(runs).where(inArray(runs.userId, [owner, stranger]));
  await ctx.cleanup();
}, 60_000);

let fileSeq = 0;

async function localImage(width: number, height: number): Promise<string> {
  fileSeq += 1;
  const folder = "deliverable-test";
  const name = `dlv-${ctx.suffix}-${fileSeq}.png`;
  const file = path.join(uploadRoot(), folder, name);
  await mkdir(path.dirname(file), { recursive: true });
  const buffer = await sharp({
    create: { width, height, channels: 3, background: { r: 180, g: 190, b: 200 } },
  })
    .png()
    .toBuffer();
  await writeFile(file, buffer);
  const url = `/api/media/${folder}/${name}`;
  uploadedUrls.push(url);
  return url;
}

describe("商品成品汇总与导出", () => {
  it("按商品汇总成品，导出 ZIP 只包含本人可读图片，越权返回 404", async () => {
    const product = await createProduct(owner, {
      title: `zz_${ctx.suffix}_成品导出`,
      category: "服饰",
      brand: "屾哥",
      priceBand: "99-199",
      sellingPoints: ["透气"],
      audience: "通勤女性",
      scenes: ["办公室"],
    });
    createdProducts.push(product.id);
    await addProductAsset(owner, product.id, {
      role: "main",
      url: "https://example.com/deliverable-reference.jpg",
    });

    const suite = await planMainImageSuite(owner, product.id, { shot_count: 5 });
    const shot = suite.shots[0]!;
    await generateMainImageShot(owner, product.id, { run_id: suite.run_id, shot_key: shot.key });
    const url = await localImage(shot.width, shot.height);
    mockState.status = { state: "succeeded", assets: [{ url }] };
    await refreshMainImageSuite(owner, product.id, suite.run_id);

    mockState.vision = {
      enabled: true,
      payload: {
        consistency: { passed: true, score: 90, issues: [] },
        text: { passed: true, issues: [] },
        person: { present: false, passed: true, issues: [] },
        note: "成品校验",
      },
    };
    await runProductionQa(owner, product.id, "main", { run_id: suite.run_id, key: shot.key });

    const items = await listProductDeliverables(owner, product.id);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      type: "image_set",
      run_id: suite.run_id,
      qa_status: "pending",
      expected_items: 5,
    });
    expect(items[0]!.assets).toHaveLength(1);
    expect(items[0]!.assets[0]!.url).toBe(url);

    expect(await listProductDeliverables(stranger, product.id)).toHaveLength(0);
    await expect(
      buildDeliverableArchive(stranger, product.id, suite.run_id, "image_set"),
    ).rejects.toMatchObject({ status: 404 });

    const archive = await buildDeliverableArchive(owner, product.id, suite.run_id, "image_set");
    expect(archive.fileName).toBe(`main-images-run${suite.run_id}.zip`);
    const files = readZip(archive.buffer);
    expect(files).toHaveLength(4);
    expect(files.map((file) => file.name)).toEqual(
      expect.arrayContaining(["manifest.json", "清单.csv", "版权与AI标识说明.md"]),
    );
    const image = files.find((file) => file.name.endsWith(".png"))!;
    expect(image.name).toContain("主图-1.png");
    expect(image.data.length).toBeGreaterThan(100);
  }, 240_000);

  it("供应商画幅偏差自动裁切到目标规格并接入成品、ready 与导出", async () => {
    const product = await createProduct(owner, {
      title: `zz_${ctx.suffix}_裁切交付`,
      category: "服饰",
      brand: "屾哥",
      priceBand: "99-199",
      sellingPoints: ["透气"],
      audience: "通勤女性",
      scenes: ["办公室"],
    });
    createdProducts.push(product.id);
    await addProductAsset(owner, product.id, {
      role: "main",
      url: "https://example.com/deliverable-reference.jpg",
    });

    const suite = await planMainImageSuite(owner, product.id, {
      platform: "douyin_shop",
      shot_count: 5,
    });
    let refreshed = suite;
    for (const shot of suite.shots) {
      mockState.status = { state: "running", assets: [] };
      await generateMainImageShot(owner, product.id, { run_id: suite.run_id, shot_key: shot.key });
      const [width, height] =
        shot.aspect_ratio === "3:4"
          ? [1024, 1536]
          : shot.aspect_ratio === "16:9"
            ? [1536, 1024]
            : [1024, 1024];
      const url = await localImage(width, height);
      mockState.status = { state: "succeeded", assets: [{ url }] };
      refreshed = await refreshMainImageSuite(owner, product.id, suite.run_id);
      const current = refreshed.shots.find((item) => item.key === shot.key)!;
      expect(current.asset_url).toBe(url);
      const crop = current.crops.find((item) => item.ratio === shot.aspect_ratio);
      expect(crop).toMatchObject({ width: shot.width, height: shot.height });
      expect(crop?.url).not.toBe(url);
      uploadedUrls.push(crop!.url);
    }

    mockState.vision = {
      enabled: true,
      payload: {
        consistency: { passed: true, score: 92, issues: [] },
        text: { passed: true, issues: [] },
        person: { present: false, passed: true, issues: [] },
        note: "裁切后规格与视觉校验通过",
      },
    };

    let lastStatus = "";
    for (const shot of refreshed.shots) {
      const result = await runProductionQa(owner, product.id, "main", {
        run_id: suite.run_id,
        key: shot.key,
      });
      expect(result.report.status).toBe("passed");
      const specCheck = result.report.checks.find((check) => check.id === "spec");
      expect(specCheck?.status).toBe("passed");
      expect(specCheck?.note).toContain(`${shot.width}×${shot.height}`);
      lastStatus = result.deliverable.qa_status;
    }
    expect(lastStatus).toBe("passed");

    const items = await listProductDeliverables(owner, product.id);
    const saved = items.find((item) => item.run_id === suite.run_id && item.type === "image_set")!;
    expect(saved.qa_status).toBe("passed");
    expect(saved.assets).toHaveLength(5);

    const finalSuite = await refreshMainImageSuite(owner, product.id, suite.run_id);
    for (const shot of finalSuite.shots) {
      const crop = shot.crops.find((item) => item.ratio === shot.aspect_ratio)!;
      const asset = saved.assets.find((item) => item.key === shot.key);
      expect(asset?.url).toBe(crop.url);
    }

    const ready = await markProductionReady(owner, "main", suite.run_id);
    expect(ready.status).toBe("ready");

    const archive = await buildDeliverableArchive(owner, product.id, suite.run_id, "image_set");
    const files = readZip(archive.buffer);
    const images = files.filter(
      (file) => !file.name.endsWith(".json") && !file.name.endsWith(".csv") && !file.name.endsWith(".md"),
    );
    expect(images).toHaveLength(5);
    const dimensions: string[] = [];
    for (const image of images) {
      const meta = await sharp(image.data).metadata();
      dimensions.push(`${meta.width}x${meta.height}`);
    }
    expect(dimensions.sort()).toEqual(
      [
        "1200x1200",
        "1200x1600",
        "1200x1600",
        "1200x1600",
        "1920x1080",
      ].sort(),
    );
  }, 240_000);
});
