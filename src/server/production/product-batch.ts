import { and, desc, eq, inArray } from "drizzle-orm";

import {
  buildExportCsv,
  buildExportManifest,
  buildExportNotice,
  exportTypeLabel,
  sanitizeExportSegment,
  uniqueZipName,
  type ExportFileRecord,
  type ExportItemRecord,
} from "@/lib/export-package";
import {
  BATCH_MAX_ITEMS,
  BATCH_RECIPE_KEY,
  BATCH_RECIPE_META,
  batchItemPlaceholder,
  batchPlatformLabel,
  batchStatusOf,
  cleanBatchProductIds,
  defaultBatchPlatform,
  isBatchPlatform,
  isBatchRecipe,
  normalizeBatchRecipe,
  type BatchItemStatus,
  type BatchRecipe,
  type ProductBatch,
  type ProductBatchItem,
} from "@/lib/product-batch";
import { isDetailImageScreen, type DetailScreen } from "@/lib/product-detail-pages";
import { isGraphicImagePage, type GraphicPage } from "@/lib/product-graphic-pack";
import { createZip, type ZipEntry } from "@/lib/zip";
import { listChannelSpecs } from "@/server/channel-specs";
import { db } from "@/server/db";
import { deliverables, runs } from "@/server/db/schema";
import { getProduct } from "@/server/products";

import { buildDeliverableFilePlan } from "./deliverables";
import { planDetailPage } from "./detail-pages";
import { planGraphicPack } from "./graphic-packs";
import { planMainImageSuite } from "./main-images";

type StoredBatchItem = {
  product_id: number;
  title: string;
  status: BatchItemStatus;
  child_run_id: number | null;
  error: string;
  started_at: number;
  finished_at: number;
};

type BatchOutput = {
  recipe: BatchRecipe;
  platform: string;
  platform_label: string;
  style_note: string;
  requirement: string;
  items: StoredBatchItem[];
  request: { recipe: BatchRecipe; platform: string; product_ids: number[] };
};

const DELIVERABLE_TYPE: Record<BatchRecipe, string> = {
  main_images: "image_set",
  detail_pages: "detail_page",
  graphic_pack: "article",
};

const BATCH_ITEM_STATUS_SET = new Set<string>(["queued", "running", "succeeded", "failed"]);

function httpError(message: string, status: 400 | 404 | 409 = 400): Error {
  return Object.assign(new Error(message), { status });
}

function text(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function seconds(value: Date | null): number {
  return value ? Math.floor(value.getTime() / 1000) : 0;
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function storedItems(value: unknown): StoredBatchItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => recordOf(entry))
    .filter((item) => {
      const productId = Number(item.product_id);
      return Number.isFinite(productId) && productId > 0;
    })
    .map((item) => ({
      product_id: Number(item.product_id),
      title: typeof item.title === "string" ? item.title : `商品 #${item.product_id}`,
      status: (BATCH_ITEM_STATUS_SET.has(String(item.status))
        ? String(item.status)
        : "queued") as BatchItemStatus,
      child_run_id: Number(item.child_run_id) > 0 ? Number(item.child_run_id) : null,
      error: typeof item.error === "string" ? item.error : "",
      started_at: Number(item.started_at) || 0,
      finished_at: Number(item.finished_at) || 0,
    }));
}

function parseOutput(value: unknown): BatchOutput {
  const data = recordOf(value);
  const recipe = normalizeBatchRecipe(data.recipe);
  const platform = typeof data.platform === "string" && data.platform
    ? data.platform
    : defaultBatchPlatform(recipe);
  return {
    recipe,
    platform,
    platform_label:
      typeof data.platform_label === "string" && data.platform_label
        ? data.platform_label
        : batchPlatformLabel(recipe, platform),
    style_note: typeof data.style_note === "string" ? data.style_note : "",
    requirement: typeof data.requirement === "string" ? data.requirement : "",
    items: storedItems(data.items),
    request:
      data.request && typeof data.request === "object"
        ? (data.request as BatchOutput["request"])
        : { recipe, platform, product_ids: [] },
  };
}

function countImages(recipe: BatchRecipe, output: unknown): {
  total: number;
  done: number;
  renders: number;
} {
  const data = recordOf(output);
  if (recipe === "main_images") {
    const shots = Array.isArray(data.shots) ? data.shots.map(recordOf) : [];
    const done = shots.filter((shot) => {
      const asset = typeof shot.asset_url === "string" ? shot.asset_url : "";
      return Boolean(asset) || shot.status === "succeeded" || shot.status === "cropped";
    }).length;
    return { total: shots.length, done, renders: 0 };
  }
  if (recipe === "detail_pages") {
    const screens = Array.isArray(data.screens) ? data.screens.map(recordOf) : [];
    const imageScreens = screens.filter((screen) =>
      isDetailImageScreen({ kind: String(screen.kind ?? "") as DetailScreen["kind"] }),
    );
    const done = imageScreens.filter((screen) => typeof screen.asset_url === "string" && screen.asset_url)
      .length;
    return {
      total: imageScreens.length,
      done,
      renders: Array.isArray(data.renders) ? data.renders.length : 0,
    };
  }
  const pages = Array.isArray(data.pages) ? data.pages.map(recordOf) : [];
  const imagePages = pages.filter((page) =>
    isGraphicImagePage({ kind: String(page.kind ?? "") as GraphicPage["kind"] }),
  );
  const done = imagePages.filter((page) => typeof page.asset_url === "string" && page.asset_url).length;
  const cards = pages.filter((page) => typeof page.card_url === "string" && page.card_url).length;
  return { total: imagePages.length, done, renders: cards };
}

async function hydrateItems(output: BatchOutput, userId: number): Promise<ProductBatchItem[]> {
  const items = output.items.map((item) => {
    const view = batchItemPlaceholder(item.product_id, item.title);
    view.status = item.status;
    view.child_run_id = item.child_run_id;
    view.error = item.error;
    view.update_time = item.finished_at;
    return view;
  });
  const childIds = items
    .map((item) => item.child_run_id)
    .filter((id): id is number => typeof id === "number" && id > 0);
  if (!childIds.length) return items;

  const [childRows, deliverableRows] = await Promise.all([
    db
      .select({ id: runs.id, output: runs.output })
      .from(runs)
      .where(inArray(runs.id, childIds)),
    db
      .select({
        runId: deliverables.runId,
        type: deliverables.type,
        status: deliverables.status,
        qaStatus: deliverables.qaStatus,
      })
      .from(deliverables)
      .where(
        and(
          eq(deliverables.userId, userId),
          inArray(deliverables.runId, childIds),
          eq(deliverables.type, DELIVERABLE_TYPE[output.recipe]),
        ),
      )
      .orderBy(desc(deliverables.id)),
  ]);

  const runMap = new Map(childRows.map((row) => [row.id, row.output]));
  const deliverableMap = new Map<number, (typeof deliverableRows)[number]>();
  for (const row of deliverableRows) {
    if (!deliverableMap.has(row.runId)) deliverableMap.set(row.runId, row);
  }

  for (const item of items) {
    if (!item.child_run_id) continue;
    const runOutput = runMap.get(item.child_run_id);
    if (runOutput !== undefined) {
      const progress = countImages(output.recipe, runOutput);
      item.images_total = progress.total;
      item.images_done = progress.done;
      item.renders = progress.renders;
    }
    const deliverable = deliverableMap.get(item.child_run_id);
    if (deliverable) {
      item.deliverable_type = deliverable.type;
      item.deliverable_status = deliverable.status;
      item.deliverable_qa = deliverable.qaStatus;
      item.deliverable_run_id = item.child_run_id;
    }
  }
  return items;
}

async function batchRow(
  userId: number,
  runId?: number | null,
): Promise<typeof runs.$inferSelect | null> {
  const condition = runId
    ? and(eq(runs.id, runId), eq(runs.userId, userId), eq(runs.recipeKey, BATCH_RECIPE_KEY))
    : and(eq(runs.userId, userId), eq(runs.recipeKey, BATCH_RECIPE_KEY));
  const [row] = await db.select().from(runs).where(condition).orderBy(desc(runs.id)).limit(1);
  return row ?? null;
}

export async function getProductBatch(
  userId: number,
  runId?: number | null,
): Promise<ProductBatch | null> {
  const row = await batchRow(userId, runId);
  if (!row) return null;
  const output = parseOutput(row.output);
  const items = await hydrateItems(output, userId);
  return {
    run_id: row.id,
    recipe: output.recipe,
    recipe_label: BATCH_RECIPE_META[output.recipe].label,
    platform: output.platform,
    platform_label: output.platform_label,
    style_note: output.style_note,
    requirement: output.requirement,
    status: batchStatusOf(items),
    items,
    create_time: seconds(row.createTime),
  };
}

export async function createProductBatch(
  userId: number,
  input: {
    recipe?: unknown;
    platform?: unknown;
    product_ids?: unknown;
    style_note?: unknown;
    requirement?: unknown;
  },
): Promise<ProductBatch> {
  if (input.recipe !== undefined && !isBatchRecipe(input.recipe)) {
    throw httpError("不支持的批量配方");
  }
  const recipe = normalizeBatchRecipe(input.recipe);
  const platform = text(input.platform, 32) || defaultBatchPlatform(recipe);
  if (!isBatchPlatform(recipe, platform)) {
    throw httpError(`「${BATCH_RECIPE_META[recipe].label}」不支持平台 ${platform}`);
  }
  if (Array.isArray(input.product_ids) && input.product_ids.length > BATCH_MAX_ITEMS) {
    throw httpError(`单次最多 ${BATCH_MAX_ITEMS} 个商品`);
  }
  const productIds = cleanBatchProductIds(input.product_ids);
  if (!productIds.length) throw httpError("请选择至少 1 个商品");

  const owned = await Promise.all(productIds.map((id) => getProduct(userId, id)));
  const styleNote = text(input.style_note, 500);
  const requirement = text(input.requirement, 2_000);
  const items: StoredBatchItem[] = owned.map(({ product }) => ({
    product_id: product.id,
    title: product.title,
    status: "queued",
    child_run_id: null,
    error: "",
    started_at: 0,
    finished_at: 0,
  }));
  const output: BatchOutput = {
    recipe,
    platform,
    platform_label: batchPlatformLabel(recipe, platform),
    style_note: styleNote,
    requirement,
    items,
    request: { recipe, platform, product_ids: productIds },
  };
  const now = new Date();
  const [row] = await db
    .insert(runs)
    .values({
      userId,
      kind: "batch",
      recipeKey: BATCH_RECIPE_KEY,
      recipeVersion: "m4-v1",
      status: "queued",
      estimatePoints: 0,
      actualPoints: 0,
      inputs: { recipe, platform, product_ids: productIds, style_note: styleNote, requirement },
      output,
      manifestSnapshot: {
        source: "products",
        batch: { recipe, platform, count: items.length },
      },
      updateTime: now,
    })
    .returning();
  if (!row) throw httpError("创建批量任务失败");
  return (await getProductBatch(userId, row.id))!;
}

async function runPlanner(
  userId: number,
  item: StoredBatchItem,
  output: BatchOutput,
): Promise<number> {
  const common = {
    platform: output.platform,
    style_note: output.style_note,
    requirement: output.requirement,
  };
  if (output.recipe === "main_images") {
    const suite = await planMainImageSuite(userId, item.product_id, common);
    return suite.run_id;
  }
  if (output.recipe === "detail_pages") {
    const page = await planDetailPage(userId, item.product_id, { ...common, screen_count: 8 });
    return page.run_id;
  }
  const pack = await planGraphicPack(userId, item.product_id, common);
  return pack.run_id;
}

async function finishItem(
  userId: number,
  runId: number,
  productId: number,
  result: { childRunId: number } | { error: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(runs)
      .where(and(eq(runs.id, runId), eq(runs.userId, userId), eq(runs.recipeKey, BATCH_RECIPE_KEY)))
      .limit(1)
      .for("update");
    if (!row) return;
    const output = parseOutput(row.output);
    const item = output.items.find((entry) => entry.product_id === productId);
    if (!item || item.status !== "running") return;
    const now = Date.now();
    item.finished_at = now;
    if ("childRunId" in result) {
      item.status = "succeeded";
      item.child_run_id = result.childRunId;
      item.error = "";
    } else {
      item.status = "failed";
      item.error = result.error.slice(0, 300);
    }
    const status = batchStatusOf(output.items);
    await tx
      .update(runs)
      .set({
        output: { ...output, items: output.items },
        status,
        finishedAt: status === "succeeded" || status === "failed" ? new Date(now) : null,
        updateTime: new Date(now),
      })
      .where(eq(runs.id, runId));
  });
}

/**
 * 处理队列中的下一个商品：一次只规划一个商品，避免单次请求过长与并发重复提交。
 * 队列里有运行中的商品时直接返回当前视图，由调用方等待后再推进。
 */
export async function pumpProductBatch(userId: number, runId: number): Promise<ProductBatch> {
  const claim = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(runs)
      .where(and(eq(runs.id, runId), eq(runs.userId, userId), eq(runs.recipeKey, BATCH_RECIPE_KEY)))
      .limit(1)
      .for("update");
    if (!row) throw httpError("批量任务不存在", 404);
    const output = parseOutput(row.output);
    const now = Date.now();
    const staleBefore = now - 5 * 60_000;
    let recovered = false;
    for (const item of output.items) {
      if (item.status === "running" && item.started_at > 0 && item.started_at < staleBefore) {
        item.status = "failed";
        item.error = "规划超时，请单点重跑";
        item.finished_at = now;
        recovered = true;
      }
    }
    if (output.items.some((item) => item.status === "running")) {
      if (recovered) {
        await tx
          .update(runs)
          .set({ output: { ...output, items: output.items }, updateTime: new Date(now) })
          .where(eq(runs.id, runId));
      }
      return null;
    }
    const item = output.items.find((entry) => entry.status === "queued");
    if (!item) {
      const status = batchStatusOf(output.items);
      if (status !== row.status || recovered) {
        await tx
          .update(runs)
          .set({
            output: { ...output, items: output.items },
            status,
            finishedAt: status === "succeeded" || status === "failed" ? new Date(now) : null,
            updateTime: new Date(now),
          })
          .where(eq(runs.id, runId));
      }
      return null;
    }
    item.status = "running";
    item.started_at = now;
    item.error = "";
    await tx
      .update(runs)
      .set({
        output: { ...output, items: output.items },
        status: "running",
        startedAt: row.startedAt ?? new Date(now),
        finishedAt: null,
        updateTime: new Date(now),
      })
      .where(eq(runs.id, runId));
    return { item, output };
  });

  if (claim) {
    try {
      const childRunId = await runPlanner(userId, claim.item, claim.output);
      await finishItem(userId, runId, claim.item.product_id, { childRunId });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "方案规划失败";
      await finishItem(userId, runId, claim.item.product_id, { error: message });
    }
  }
  return (await getProductBatch(userId, runId))!;
}

export async function retryProductBatchItem(
  userId: number,
  runId: number,
  productId: number,
): Promise<ProductBatch> {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(runs)
      .where(and(eq(runs.id, runId), eq(runs.userId, userId), eq(runs.recipeKey, BATCH_RECIPE_KEY)))
      .limit(1)
      .for("update");
    if (!row) throw httpError("批量任务不存在", 404);
    const output = parseOutput(row.output);
    const item = output.items.find((entry) => entry.product_id === productId);
    if (!item) throw httpError("商品不在该批量任务中", 404);
    if (item.status !== "failed") throw httpError("只有失败的商品可以单点重跑");
    item.status = "queued";
    item.error = "";
    item.child_run_id = null;
    item.started_at = 0;
    item.finished_at = 0;
    const status = batchStatusOf(output.items);
    await tx
      .update(runs)
      .set({
        output: { ...output, items: output.items },
        status,
        finishedAt: null,
        updateTime: new Date(),
      })
      .where(eq(runs.id, runId));
  });
  return (await getProductBatch(userId, runId))!;
}

const EMPTY_EXPORT_MESSAGE = "批次内还没有可导出的成品，请先在商品面板完成出图、渲染与质检";

export type ProductBatchArchive = {
  fileName: string;
  buffer: Buffer;
  skipped: number;
  items: number;
  files: number;
};

/**
 * 批量整包导出：按批次内已生成成品的商品分目录打包，
 * 文件名按渠道规格命名规则生成，附清单、manifest 与版权/AI 标识说明。
 * 只导出已有 deliverable 的商品；方案阶段商品会被忽略。
 */
export async function buildProductBatchArchive(
  userId: number,
  runId: number,
): Promise<ProductBatchArchive> {
  const row = await batchRow(userId, runId);
  if (!row) throw httpError("批量任务不存在", 404);
  const output = parseOutput(row.output);
  const type = DELIVERABLE_TYPE[output.recipe];
  const childIds = output.items
    .map((item) => item.child_run_id)
    .filter((id): id is number => typeof id === "number" && id > 0);
  if (!childIds.length) throw httpError(EMPTY_EXPORT_MESSAGE);

  const rows = await db
    .select({ deliverable: deliverables, runId: deliverables.runId })
    .from(deliverables)
    .innerJoin(runs, eq(runs.id, deliverables.runId))
    .where(
      and(
        eq(deliverables.userId, userId),
        inArray(deliverables.runId, childIds),
        eq(deliverables.type, type),
      ),
    )
    .orderBy(desc(deliverables.id));
  const byRun = new Map<number, typeof deliverables.$inferSelect>();
  for (const entry of rows) {
    if (!byRun.has(entry.runId)) byRun.set(entry.runId, entry.deliverable);
  }
  if (!byRun.size) throw httpError(EMPTY_EXPORT_MESSAGE);

  const specMap = new Map((await listChannelSpecs()).map((spec) => [spec.id, spec]));
  const now = new Date();
  const usedFolders = new Set<string>();
  const entries: ZipEntry[] = [];
  const files: ExportFileRecord[] = [];
  const exportItems: ExportItemRecord[] = [];
  const namingNotes = new Set<string>();
  let skipped = 0;

  for (const item of output.items) {
    const childRunId = item.child_run_id;
    if (!childRunId) continue;
    const deliverable = byRun.get(childRunId);
    if (!deliverable) continue;
    const spec = specMap.get(deliverable.channel) ?? null;
    const folder = uniqueZipName(
      sanitizeExportSegment(item.title, `商品${item.product_id}`),
      usedFolders,
    );
    const plan = await buildDeliverableFilePlan({
      row: deliverable,
      type,
      productTitle: item.title,
      channelSpec: spec,
      date: now,
    });
    skipped += plan.skipped;
    for (const file of plan.files) {
      const path = `${folder}/${file.name}`;
      entries.push({ name: path, data: file.data });
      files.push({
        path,
        product: item.title,
        product_id: item.product_id,
        type,
        type_label: exportTypeLabel(type),
        kind: file.kind,
        role: file.role,
        channel: spec?.id ?? deliverable.channel,
        channel_label: spec?.label ?? deliverable.channel,
        qa_status: deliverable.qaStatus,
        status: deliverable.status,
        source_url: file.source_url,
      });
    }
    const report = recordOf(deliverable.qaReport);
    const renderCount = Array.isArray(report.renders) ? report.renders.length : 0;
    exportItems.push({
      product_id: item.product_id,
      title: item.title,
      run_id: childRunId,
      deliverable_id: deliverable.id,
      type,
      qa_status: deliverable.qaStatus,
      status: deliverable.status,
      channel: spec?.id ?? deliverable.channel,
      channel_label: spec?.label ?? deliverable.channel,
      asset_count: Array.isArray(deliverable.assets) ? deliverable.assets.length : 0,
      render_count: renderCount,
    });
    namingNotes.add(
      spec ? `渠道「${spec.label}」命名规则：${spec.naming}` : "未绑定渠道的成品按默认序号命名。",
    );
  }
  if (!entries.length) throw httpError("批次成品均不可读取，无法导出");
  if (skipped) {
    entries.push({
      name: "_missing.txt",
      data: Buffer.from(`有 ${skipped} 个文件读取失败，未包含在压缩包内。\n`, "utf8"),
    });
  }

  entries.push({
    name: "manifest.json",
    data: Buffer.from(
      buildExportManifest({
        scope: "batch",
        generatedAt: now,
        batch: {
          run_id: row.id,
          recipe: output.recipe,
          recipe_label: BATCH_RECIPE_META[output.recipe].label,
          platform: output.platform,
          platform_label: output.platform_label,
          style_note: output.style_note,
        },
        items: exportItems,
        files,
        skipped,
      }),
      "utf8",
    ),
  });
  entries.push({ name: "清单.csv", data: Buffer.from(buildExportCsv(files), "utf8") });
  entries.push({
    name: "版权与AI标识说明.md",
    data: Buffer.from(
      buildExportNotice({
        scope: "batch",
        generatedAt: now,
        scopeLabel: `批次 #${row.id} · ${BATCH_RECIPE_META[output.recipe].label}（${exportItems.length}/${output.items.length} 个商品有成品）`,
        fileCount: files.length,
        namingNotes: [...namingNotes],
      }),
      "utf8",
    ),
  });

  return {
    fileName: `batch-run${runId}.zip`,
    buffer: createZip(entries),
    skipped,
    items: exportItems.length,
    files: files.length,
  };
}
