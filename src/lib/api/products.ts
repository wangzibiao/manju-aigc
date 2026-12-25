import type { ImageQaReport, ProductionDeliverable } from "@/lib/image-qa";
import type { ProductBatch } from "@/lib/product-batch";
import type { DetailPage, DetailPlanInput } from "@/lib/product-detail-pages";
import type { GraphicPack, GraphicPlanInput } from "@/lib/product-graphic-pack";
import type { MainImagePlanInput, MainImageSuite } from "@/lib/product-main-images";
import type { ItemSwapPlanInput, ItemSwapRun } from "@/lib/product-item-swap";
import type { PersonSwapPlanInput, PersonSwapRun } from "@/lib/product-person-swap";

import { localRequest } from "./client";

export type ProductRecord = {
  id: number;
  user_id: number;
  title: string;
  category: string;
  brand: string;
  price_band: string;
  selling_points: string[];
  audience: string;
  scenes: string[];
  compliance_note: string;
  status: string;
  meta: Record<string, unknown>;
  create_time: number;
  update_time: number;
};

export type ProductListItem = ProductRecord & {
  asset_count: number;
  cover_url: string;
};

export type ProductAsset = {
  id: number;
  product_id: number;
  role: string;
  url: string;
  name: string;
  meta: Record<string, unknown>;
  sort: number;
  version: number;
  create_time: number;
  update_time: number;
};

export type ProductRun = {
  id: number;
  status: string;
  recipe_key: string | null;
  actual_points: number;
  actual_cost: string;
  error: string;
  create_time: number | null;
  finished_time: number | null;
};

export type ProductInput = {
  title?: string;
  category?: string;
  brand?: string;
  priceBand?: string;
  sellingPoints?: string[];
  audience?: string;
  scenes?: string[];
  complianceNote?: string;
  status?: string;
};

export function fetchProductWorkbenchAccess(): Promise<{ enabled: boolean }> {
  return localRequest<{ enabled: boolean }>("/api/front/products/access");
}

export function listProducts(query: {
  status?: string;
  keyword?: string;
  limit?: number;
  offset?: number;
} = {}): Promise<ProductListItem[]> {
  const params = new URLSearchParams();
  if (query.status) params.set("status", query.status);
  if (query.keyword) params.set("keyword", query.keyword);
  if (query.limit) params.set("limit", String(query.limit));
  if (query.offset) params.set("offset", String(query.offset));
  const suffix = params.toString();
  return localRequest<ProductListItem[]>(`/api/front/products${suffix ? `?${suffix}` : ""}`);
}

export function getProduct(id: number): Promise<{ product: ProductRecord; assets: ProductAsset[] }> {
  return localRequest(`/api/front/products/${id}`);
}

export function createProduct(input: ProductInput): Promise<ProductRecord> {
  return localRequest<ProductRecord>("/api/front/products", { method: "POST", body: input });
}

export function updateProduct(id: number, input: ProductInput): Promise<ProductRecord> {
  return localRequest<ProductRecord>(`/api/front/products/${id}`, { method: "PATCH", body: input });
}

export function deleteProduct(id: number): Promise<{ id: number }> {
  return localRequest<{ id: number }>(`/api/front/products/${id}`, { method: "DELETE" });
}

export function addProductAsset(
  productId: number,
  input: { role: string; url: string; name?: string; sort?: number },
): Promise<ProductAsset> {
  return localRequest<ProductAsset>(`/api/front/products/${productId}/assets`, {
    method: "POST",
    body: input,
  });
}

export function removeProductAsset(productId: number, assetId: number): Promise<{ id: number }> {
  return localRequest<{ id: number }>(`/api/front/products/${productId}/assets/${assetId}`, {
    method: "DELETE",
  });
}

export function listProductRuns(productId: number): Promise<{ items: ProductRun[]; total: number }> {
  return localRequest(`/api/front/products/${productId}/runs`);
}

export async function uploadProductFile(file: File): Promise<{ url: string; fileName: string }> {
  const form = new FormData();
  form.append("file", file);
  return localRequest<{ url: string; fileName: string }>("/api/front/uploads", {
    method: "POST",
    formData: form,
  });
}

export function fetchMainImageSuite(
  productId: number,
  runId?: number,
): Promise<{ suite: MainImageSuite | null; deliverable: ProductionDeliverable | null }> {
  const suffix = runId ? `?run_id=${runId}` : "";
  return localRequest<{ suite: MainImageSuite | null; deliverable: ProductionDeliverable | null }>(
    `/api/front/products/${productId}/main-images${suffix}`,
  );
}

export function planMainImageSuite(productId: number, input: MainImagePlanInput): Promise<MainImageSuite> {
  return localRequest<MainImageSuite>(`/api/front/products/${productId}/main-images/plan`, {
    method: "POST",
    body: input,
  });
}

export type QaActionData = {
  suite?: MainImageSuite;
  page?: DetailPage;
  pack?: GraphicPack;
  task_id?: number;
  state?: string;
  points?: number;
  deliverable?: ProductionDeliverable;
  report?: ImageQaReport;
};

export function mainImageShotAction(
  productId: number,
  input: {
    run_id: number;
    shot_key: string;
    action: "generate" | "screen" | "crop" | "select" | "qa" | "waive" | "ready";
    force?: boolean;
    task_id?: number;
    ratios?: string[];
    reason?: string;
  },
): Promise<QaActionData> {
  return localRequest<QaActionData>(`/api/front/products/${productId}/main-images/shots`, {
    method: "POST",
    body: input,
  });
}

export function fetchDetailPage(
  productId: number,
  runId?: number,
): Promise<{ page: DetailPage | null; deliverable: ProductionDeliverable | null }> {
  const suffix = runId ? `?run_id=${runId}` : "";
  return localRequest<{ page: DetailPage | null; deliverable: ProductionDeliverable | null }>(
    `/api/front/products/${productId}/detail-pages${suffix}`,
  );
}

export function planDetailPage(productId: number, input: DetailPlanInput): Promise<DetailPage> {
  return localRequest<DetailPage>(`/api/front/products/${productId}/detail-pages/plan`, {
    method: "POST",
    body: input,
  });
}

export function detailScreenAction(
  productId: number,
  input: {
    run_id: number;
    screen_key: string;
    action: "generate" | "select" | "qa" | "waive" | "ready" | "update" | "move";
    force?: boolean;
    task_id?: number;
    reason?: string;
    headline?: string;
    bullets?: string[];
    rows?: { label: string; value: string }[];
    note?: string;
    direction?: "up" | "down";
  },
): Promise<QaActionData> {
  return localRequest<QaActionData>(`/api/front/products/${productId}/detail-pages/screens`, {
    method: "POST",
    body: input,
  });
}

export type ProductDeliverableItem = ProductionDeliverable & {
  run_id: number;
  recipe: string;
  expected_items: number;
  assets: { key?: string; kind?: string; role?: string; url: string }[];
  renders: { width: number; height: number; url: string }[];
};

export function listProductDeliverables(
  productId: number,
): Promise<{ items: ProductDeliverableItem[] }> {
  return localRequest<{ items: ProductDeliverableItem[] }>(
    `/api/front/products/${productId}/deliverables`,
  );
}

export function deliverableExportUrl(
  productId: number,
  runId: number,
  type: "main" | "detail" | "article",
): string {
  return `/api/front/products/${productId}/deliverables/${runId}/export?type=${type}`;
}

export function fetchGraphicPack(
  productId: number,
  runId?: number,
): Promise<{ pack: GraphicPack | null; deliverable: ProductionDeliverable | null }> {
  const suffix = runId ? `?run_id=${runId}` : "";
  return localRequest<{ pack: GraphicPack | null; deliverable: ProductionDeliverable | null }>(
    `/api/front/products/${productId}/graphic-packs${suffix}`,
  );
}

export function planGraphicPack(productId: number, input: GraphicPlanInput): Promise<GraphicPack> {
  return localRequest<GraphicPack>(`/api/front/products/${productId}/graphic-packs/plan`, {
    method: "POST",
    body: input,
  });
}

export function graphicPackAction(
  productId: number,
  input: {
    run_id: number;
    page_key?: string;
    action:
      | "generate"
      | "select"
      | "qa"
      | "waive"
      | "update"
      | "article"
      | "render"
      | "ready";
    force?: boolean;
    task_id?: number;
    reason?: string;
    headline?: string;
    bullets?: string[];
    note?: string;
    title?: string;
    hook?: string;
    body?: string[];
    tags?: string[];
    cta?: string;
  },
): Promise<QaActionData> {
  return localRequest<QaActionData>(`/api/front/products/${productId}/graphic-packs/pages`, {
    method: "POST",
    body: input,
  });
}

export function renderDetailPage(
  productId: number,
  input: { run_id: number; width: 750 | 1242 },
): Promise<{ page: DetailPage }> {
  return localRequest<{ page: DetailPage }>(`/api/front/products/${productId}/detail-pages/render`, {
    method: "POST",
    body: input,
  });
}

export function fetchPersonSwap(
  productId: number,
  runId?: number,
): Promise<{ run: PersonSwapRun | null }> {
  const suffix = runId ? `?run_id=${runId}` : "";
  return localRequest<{ run: PersonSwapRun | null }>(
    `/api/front/products/${productId}/person-swap${suffix}`,
  );
}

export function planPersonSwap(
  productId: number,
  input: PersonSwapPlanInput,
): Promise<{ run: PersonSwapRun; points: number }> {
  return localRequest<{ run: PersonSwapRun; points: number }>(
    `/api/front/products/${productId}/person-swap/plan`,
    { method: "POST", body: input },
  );
}

export function personSwapAction(
  productId: number,
  input: {
    run_id: number;
    action: "generate" | "refresh" | "select";
    count?: number;
    task_id?: number;
    force?: boolean;
  },
): Promise<{ run: PersonSwapRun }> {
  return localRequest<{ run: PersonSwapRun }>(
    `/api/front/products/${productId}/person-swap/actions`,
    { method: "POST", body: input },
  );
}

export function fetchItemSwap(
  productId: number,
  runId?: number,
): Promise<{ run: ItemSwapRun | null }> {
  const suffix = runId ? `?run_id=${runId}` : "";
  return localRequest<{ run: ItemSwapRun | null }>(
    `/api/front/products/${productId}/item-swap${suffix}`,
  );
}

export function planItemSwap(
  productId: number,
  input: ItemSwapPlanInput,
): Promise<{ run: ItemSwapRun; points: number }> {
  return localRequest<{ run: ItemSwapRun; points: number }>(
    `/api/front/products/${productId}/item-swap/plan`,
    { method: "POST", body: input },
  );
}

export function itemSwapAction(
  productId: number,
  input: {
    run_id: number;
    action: "generate" | "refresh" | "select";
    count?: number;
    task_id?: number;
    force?: boolean;
  },
): Promise<{ run: ItemSwapRun }> {
  return localRequest<{ run: ItemSwapRun }>(
    `/api/front/products/${productId}/item-swap/actions`,
    { method: "POST", body: input },
  );
}

export type ProductBatchInput = {
  recipe: string;
  platform: string;
  product_ids: number[];
  style_note?: string;
  requirement?: string;
};

export function fetchProductBatch(
  runId?: number,
): Promise<{ batch: ProductBatch | null }> {
  const suffix = runId ? `?run_id=${runId}` : "";
  return localRequest<{ batch: ProductBatch | null }>(`/api/front/products/batch${suffix}`);
}

export function createProductBatch(
  input: ProductBatchInput,
): Promise<{ batch: ProductBatch }> {
  return localRequest<{ batch: ProductBatch }>("/api/front/products/batch", {
    method: "POST",
    body: input,
  });
}

export function productBatchAction(
  runId: number,
  input: { action: "pump" | "retry"; product_id?: number },
): Promise<{ batch: ProductBatch }> {
  return localRequest<{ batch: ProductBatch }>(`/api/front/products/batch/${runId}/actions`, {
    method: "POST",
    body: input,
  });
}

export function productBatchExportUrl(runId: number): string {
  return `/api/front/products/batch/${runId}/export`;
}
