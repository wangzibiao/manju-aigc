import { ecommercePlatformGroups } from "@/lib/ecommerce-visual";
import {
  GRAPHIC_PLATFORMS,
  GRAPHIC_PLATFORM_TONE,
  isGraphicPlatform,
  type GraphicPlatform,
} from "@/lib/product-graphic-pack";

export const BATCH_RECIPE_KEY = "products:batch";
export const BATCH_MAX_ITEMS = 10;

export type BatchRecipe = "main_images" | "detail_pages" | "graphic_pack";

export const BATCH_RECIPE_META: Record<
  BatchRecipe,
  { label: string; description: string; paid_note: string }
> = {
  main_images: {
    label: "主图套装",
    description: "定位/承诺/证据/场景/收尾 5 张起，逐商品产出成套方案卡片。",
    paid_note: "方案阶段不扣点；进入商品工作台逐张出图时才按张扣点。",
  },
  detail_pages: {
    label: "详情页",
    description: "8 屏详情结构（5 图 + 3 模板文字），逐商品产出可渲染方案。",
    paid_note: "方案阶段不扣点；生成图片屏与渲染长图时按屏扣点。",
  },
  graphic_pack: {
    label: "图文包",
    description: "6 张 3:4 图文卡片 + 小红书/抖音种草长文，逐商品成套。",
    paid_note: "方案阶段不扣点；逐页出图与渲染时才按张扣点。",
  },
};

export const BATCH_RECIPES: BatchRecipe[] = ["main_images", "detail_pages", "graphic_pack"];

export type BatchPlatformOption = { id: string; label: string };

const ECOM_PLATFORM_OPTIONS: BatchPlatformOption[] = ecommercePlatformGroups().flatMap((group) =>
  group.platforms.map((platform) => ({ id: platform.id, label: platform.label })),
);

const GRAPHIC_PLATFORM_OPTIONS: BatchPlatformOption[] = GRAPHIC_PLATFORMS.map((id) => ({
  id,
  label: GRAPHIC_PLATFORM_TONE[id].label,
}));

export function isBatchRecipe(value: unknown): value is BatchRecipe {
  return typeof value === "string" && (BATCH_RECIPES as string[]).includes(value);
}

export function normalizeBatchRecipe(value: unknown): BatchRecipe {
  return isBatchRecipe(value) ? value : "main_images";
}

export function batchPlatformOptions(recipe: BatchRecipe): BatchPlatformOption[] {
  return recipe === "graphic_pack" ? GRAPHIC_PLATFORM_OPTIONS : ECOM_PLATFORM_OPTIONS;
}

export function defaultBatchPlatform(recipe: BatchRecipe): string {
  return recipe === "graphic_pack" ? "xiaohongshu" : "taobao";
}

export function isBatchPlatform(recipe: BatchRecipe, value: unknown): boolean {
  const id = typeof value === "string" ? value.trim() : "";
  if (!id) return false;
  return batchPlatformOptions(recipe).some((option) => option.id === id);
}

export function batchPlatformLabel(recipe: BatchRecipe, value: string): string {
  if (recipe === "graphic_pack" && isGraphicPlatform(value)) {
    return GRAPHIC_PLATFORM_TONE[value as GraphicPlatform].label;
  }
  return (
    batchPlatformOptions(recipe).find((option) => option.id === value)?.label ?? value
  );
}

/** 只保留正整数、去重并按提交顺序截断到 10 个；不足下限由调用方报错。 */
export function cleanBatchProductIds(value: unknown): number[] {
  const raw = Array.isArray(value) ? value : [];
  const ids: number[] = [];
  for (const item of raw) {
    const id = Math.floor(Number(item));
    if (!Number.isFinite(id) || id <= 0 || ids.includes(id)) continue;
    ids.push(id);
  }
  return ids.slice(0, BATCH_MAX_ITEMS);
}

export type BatchItemStatus = "queued" | "running" | "succeeded" | "failed";

export const BATCH_ITEM_STATUS_LABELS: Record<BatchItemStatus, string> = {
  queued: "排队中",
  running: "规划中",
  succeeded: "已就绪",
  failed: "失败",
};

export type ProductBatchItem = {
  product_id: number;
  title: string;
  status: BatchItemStatus;
  child_run_id: number | null;
  error: string;
  /** 已完成出图的图片数（主图/详情图片屏/图文卡片） */
  images_done: number;
  images_total: number;
  /** 详情长图或图文成卡的数量 */
  renders: number;
  deliverable_type: string;
  deliverable_status: string;
  deliverable_qa: string;
  deliverable_run_id: number | null;
  update_time: number;
};

export type ProductBatchStatus = "queued" | "running" | "succeeded" | "failed";

export type ProductBatch = {
  run_id: number;
  recipe: BatchRecipe;
  recipe_label: string;
  platform: string;
  platform_label: string;
  style_note: string;
  requirement: string;
  status: ProductBatchStatus;
  items: ProductBatchItem[];
  create_time: number;
};

export function batchItemPlaceholder(productId: number, title: string): ProductBatchItem {
  return {
    product_id: productId,
    title,
    status: "queued",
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
  };
}

export function summarizeBatch(items: ProductBatchItem[]): {
  total: number;
  queued: number;
  running: number;
  succeeded: number;
  failed: number;
  done: number;
} {
  const summary = { total: items.length, queued: 0, running: 0, succeeded: 0, failed: 0, done: 0 };
  for (const item of items) {
    if (item.status === "queued") summary.queued += 1;
    else if (item.status === "running") summary.running += 1;
    else if (item.status === "succeeded") summary.succeeded += 1;
    else summary.failed += 1;
  }
  summary.done = summary.succeeded + summary.failed;
  return summary;
}

/** 由逐项状态推导批次视角状态：有运行中即运行中，全部排队才算排队。 */
export function batchStatusOf(items: { status: BatchItemStatus }[]): ProductBatchStatus {
  if (items.some((item) => item.status === "running")) return "running";
  if (items.some((item) => item.status === "queued")) {
    return items.every((item) => item.status === "queued") ? "queued" : "running";
  }
  return items.every((item) => item.status === "succeeded") ? "succeeded" : "failed";
}

export function batchStatusLabel(status: string): string {
  if (status === "succeeded") return "已完成";
  if (status === "failed") return "有失败";
  if (status === "running") return "进行中";
  return "排队中";
}

export function batchProgressPercent(item: ProductBatchItem): number {
  if (!item.images_total) return 0;
  return Math.min(100, Math.round((item.images_done / item.images_total) * 100));
}
