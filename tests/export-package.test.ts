import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { eq, inArray } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  buildExportCsv,
  buildExportManifest,
  buildExportNotice,
  extensionOf,
  sanitizeExportSegment,
  uniqueZipName,
  type ExportFileRecord,
} from "@/lib/export-package";
import { db } from "@/server/db";
import { deliverables, products, runs } from "@/server/db/schema";
import { createProduct } from "@/server/products";
import { buildDeliverableArchive } from "@/server/production/deliverables";
import {
  buildProductBatchArchive,
  createProductBatch,
} from "@/server/production/product-batch";
import { deleteStoredMedia, uploadRoot } from "@/server/storage";

import { TestContext } from "./helpers";

vi.mock("@/server/ai", () => ({
  optionalScene: vi.fn(async () => null),
  chatCompletion: vi.fn(),
  parseJsonLoose: vi.fn(() => null),
  generateReverseCopy: vi.fn(),
  analyzeImageWithVision: vi.fn(),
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

function sampleFile(overrides: Partial<ExportFileRecord> = {}): ExportFileRecord {
  return {
    path: "商品A/商品A-淘宝-·-主图-1.png",
    product: '商品"A", 套装',
    product_id: 8,
    type: "image_set",
    type_label: "主图套装",
    kind: "asset",
    role: "第 1 张",
    channel: "taobao_main",
    channel_label: "淘宝 · 主图",
    qa_status: "passed",
    status: "ready",
    source_url: "/api/media/x.png",
    ...overrides,
  };
}

describe("导出包纯逻辑", () => {
  it("清理非法字符并兜底空标题", () => {
    expect(sanitizeExportSegment(' 淘宝/主图:*?"<>|  ', "商品")).toBe("淘宝-主图");
    expect(sanitizeExportSegment("   ", "商品8")).toBe("商品8");
    expect(sanitizeExportSegment("a".repeat(80), "商品", 10)).toHaveLength(10);
  });

  it("ZIP 内重名去重且不区分大小写", () => {
    const used = new Set<string>();
    expect(uniqueZipName("a.png", used)).toBe("a.png");
    expect(uniqueZipName("A.PNG", used)).toBe("A-2.PNG");
    expect(uniqueZipName("a.png", used)).toBe("a-3.png");
  });

  it("按地址后缀推导扩展名并兜底 png", () => {
    expect(extensionOf("/api/media/x.JPG?token=1")).toBe("jpg");
    expect(extensionOf("https://cdn/x.webp")).toBe("webp");
    expect(extensionOf("https://cdn/noext")).toBe("png");
  });

  it("CSV 带 BOM、CRLF 与引号转义", () => {
    const csv = buildExportCsv([sampleFile()]);
    expect(csv.startsWith("\ufeff")).toBe(true);
    expect(csv).toContain("文件名,商品,商品ID,交付类型");
    expect(csv).toContain('"商品""A"", 套装"');
    expect(csv).toContain("图片 · 第 1 张");
    expect(csv).toContain(",通过,已交付,");
    expect(csv.endsWith("\r\n")).toBe(true);
  });

  it("manifest 输出固定版本与单包范围", () => {
    const manifest = JSON.parse(
      buildExportManifest({
        scope: "single",
        generatedAt: new Date("2026-01-02T03:04:05Z"),
        items: [],
        files: [sampleFile()],
        skipped: 1,
      }),
    );
    expect(manifest).toMatchObject({
      export_version: 1,
      generated_at: "2026-01-02T03:04:05.000Z",
      scope: "single",
      batch: null,
      skipped: 1,
    });
    expect(manifest.files).toHaveLength(1);
  });

  it("版权与 AI 标识说明覆盖关键声明与命名备注", () => {
    const notice = buildExportNotice({
      scope: "batch",
      generatedAt: new Date("2026-01-02T03:04:05Z"),
      scopeLabel: "批次 #12 · 主图套装（1/2 个商品有成品）",
      fileCount: 3,
      namingNotes: ["渠道「淘宝 · 主图」命名规则：{product}-{channel}-{index}.{ext}"],
    });
    expect(notice).toContain("# 版权与 AI 标识说明");
    expect(notice).toContain("## 版权说明");
    expect(notice).toContain("## AI 生成标识");
    expect(notice).toContain("文件按商品标题分目录");
    expect(notice).toContain("批次 #12 · 主图套装（1/2 个商品有成品）");
    expect(notice).toContain("{product}-{channel}-{index}.{ext}");
  });
});

const ctx = new TestContext();
const createdProducts: number[] = [];
const uploadedUrls: string[] = [];
let owner: number;
let stranger: number;

beforeAll(async () => {
  const a = await ctx.createUser("export_owner");
  const b = await ctx.createUser("export_stranger");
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

async function localImage(): Promise<string> {
  fileSeq += 1;
  const folder = "export-package-test";
  const name = `exp-${ctx.suffix}-${fileSeq}.png`;
  const file = path.join(uploadRoot(), folder, name);
  await mkdir(path.dirname(file), { recursive: true });
  const buffer = await sharp({
    create: { width: 800, height: 800, channels: 3, background: { r: 200, g: 180, b: 160 } },
  })
    .png()
    .toBuffer();
  await writeFile(file, buffer);
  const url = `/api/media/${folder}/${name}`;
  uploadedUrls.push(url);
  return url;
}

async function newProduct(title: string) {
  const row = await createProduct(owner, {
    title,
    category: "服饰",
    brand: "屾哥",
    priceBand: "99-199",
    sellingPoints: ["透气"],
    audience: "通勤女性",
    scenes: ["办公室"],
  });
  createdProducts.push(row.id);
  return row;
}

async function newToolRun(productId: number) {
  const [row] = await db
    .insert(runs)
    .values({ userId: owner, kind: "tool", productId, status: "draft", output: { shots: [] } })
    .returning();
  if (!row) throw new Error("创建测试 Run 失败");
  return row;
}

describe("单成品导出包", () => {
  it("按渠道命名规则打包，并附清单、manifest 与版权说明", async () => {
    const product = await newProduct(`zz_${ctx.suffix}_导出包商品`);
    const run = await newToolRun(product.id);
    const url = await localImage();
    await db.insert(deliverables).values({
      userId: owner,
      runId: run.id,
      type: "image_set",
      channel: "taobao_main",
      title: "导出包商品",
      status: "ready",
      qaStatus: "passed",
      assets: [{ key: "main", url }],
      spec: { recipe: "main_image_suite", expected_items: 1 },
      qaReport: { renders: [{ url, width: 1242, height: 6000 }] },
    });

    const archive = await buildDeliverableArchive(owner, product.id, run.id, "image_set");
    expect(archive.fileName).toBe(`main-images-run${run.id}.zip`);
    const files = readZip(archive.buffer);
    const names = files.map((file) => file.name);
    expect(names).toEqual(
      expect.arrayContaining(["manifest.json", "清单.csv", "版权与AI标识说明.md"]),
    );
    const images = names.filter((name) => name.endsWith(".png"));
    expect(images).toHaveLength(2);
    expect(images[0]).toContain("主图-1.png");
    expect(images[1]).toContain("主图-2.png");

    const manifest = JSON.parse(
      files.find((file) => file.name === "manifest.json")!.data.toString("utf8"),
    );
    expect(manifest).toMatchObject({ export_version: 1, scope: "single", skipped: 0 });
    expect(manifest.items[0]).toMatchObject({ product_id: product.id, run_id: run.id });
    expect(manifest.files).toHaveLength(2);
    expect(manifest.files[0]).toMatchObject({ channel: "taobao_main", qa_status: "passed" });

    const csv = files.find((file) => file.name === "清单.csv")!.data.toString("utf8");
    expect(csv).toContain("主图套装");
    expect(csv).toContain("通过");

    const notice = files
      .find((file) => file.name === "版权与AI标识说明.md")!
      .data.toString("utf8");
    expect(notice).toContain("AI 生成标识");
    expect(notice).toContain("成品 Run");

    await expect(
      buildDeliverableArchive(stranger, product.id, run.id, "image_set"),
    ).rejects.toMatchObject({ status: 404 });
  }, 120_000);
});

describe("批量整包导出", () => {
  it("按商品分目录只打包有成品项，并输出批次清单", async () => {
    const a = await newProduct(`zz_${ctx.suffix}_批量导出A`);
    const b = await newProduct(`zz_${ctx.suffix}_批量导出B`);
    const created = await createProductBatch(owner, {
      recipe: "main_images",
      platform: "taobao",
      product_ids: [a.id, b.id],
      style_note: "清爽通勤风",
    });

    const runA = await newToolRun(a.id);
    const runB = await newToolRun(b.id);
    const [batchRun] = await db.select().from(runs).where(eq(runs.id, created.run_id));
    const output = (batchRun?.output ?? {}) as Record<string, unknown>;
    const rawItems = Array.isArray(output.items) ? (output.items as Record<string, unknown>[]) : [];
    const now = Date.now();
    const items = rawItems.map((item) => ({
      ...item,
      status: "succeeded",
      child_run_id: item.product_id === a.id ? runA.id : runB.id,
      started_at: now,
      finished_at: now,
    }));
    await db
      .update(runs)
      .set({ status: "succeeded", output: { ...output, items }, updateTime: new Date() })
      .where(eq(runs.id, created.run_id));

    const url = await localImage();
    await db.insert(deliverables).values({
      userId: owner,
      runId: runA.id,
      type: "image_set",
      channel: "taobao_main",
      title: "批量导出A",
      status: "draft",
      qaStatus: "pending",
      assets: [{ key: "main", url }],
      spec: { recipe: "main_image_suite", expected_items: 1 },
      qaReport: { renders: [] },
    });

    const archive = await buildProductBatchArchive(owner, created.run_id);
    expect(archive.fileName).toBe(`batch-run${created.run_id}.zip`);
    expect(archive).toMatchObject({ items: 1, files: 1, skipped: 0 });

    const files = readZip(archive.buffer);
    const names = files.map((file) => file.name);
    expect(names).toContain("manifest.json");
    expect(names).toContain("清单.csv");
    expect(names).toContain("版权与AI标识说明.md");
    const png = names.find((name) => name.endsWith(".png"))!;
    const [folder, fileName] = png.split("/");
    expect(folder).toContain("批量导出A");
    expect(fileName).toContain("主图-1.png");

    const manifest = JSON.parse(
      files.find((file) => file.name === "manifest.json")!.data.toString("utf8"),
    );
    expect(manifest).toMatchObject({ scope: "batch", skipped: 0 });
    expect(manifest.batch).toMatchObject({ run_id: created.run_id, recipe: "main_images" });
    expect(manifest.items).toHaveLength(1);
    expect(manifest.items[0]).toMatchObject({ product_id: a.id, run_id: runA.id });
    expect(manifest.items.some((item: { product_id: number }) => item.product_id === b.id)).toBe(false);

    const notice = files
      .find((file) => file.name === "版权与AI标识说明.md")!
      .data.toString("utf8");
    expect(notice).toContain("1/2 个商品有成品");

    await expect(buildProductBatchArchive(stranger, created.run_id)).rejects.toMatchObject({
      status: 404,
    });
  }, 120_000);

  it("批次没有成品时拒绝导出", async () => {
    const product = await newProduct(`zz_${ctx.suffix}_空批次商品`);
    const created = await createProductBatch(owner, {
      recipe: "main_images",
      platform: "taobao",
      product_ids: [product.id],
    });
    await expect(buildProductBatchArchive(owner, created.run_id)).rejects.toThrow(
      /还没有可导出的成品/,
    );
  }, 60_000);
});
