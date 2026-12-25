"use client";

import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage, formatTime } from "@/lib/api";
import { downloadFile } from "@/lib/api/client";
import {
  createProductBatch,
  fetchProductBatch,
  listProducts,
  productBatchAction,
  productBatchExportUrl,
  type ProductListItem,
} from "@/lib/api/products";
import {
  BATCH_ITEM_STATUS_LABELS,
  BATCH_MAX_ITEMS,
  BATCH_RECIPES,
  BATCH_RECIPE_META,
  batchPlatformOptions,
  batchProgressPercent,
  batchStatusLabel,
  defaultBatchPlatform,
  summarizeBatch,
  type BatchRecipe,
  type ProductBatch,
  type ProductBatchItem,
} from "@/lib/product-batch";
import { cn } from "@/lib/utils";

const STATUS_TONE: Record<string, string> = {
  queued: "bg-surface-muted text-ink-muted",
  running: "bg-warning-soft text-warning",
  succeeded: "bg-success-soft text-success",
  failed: "bg-danger-soft text-danger",
};

const DELIVERABLE_LABELS: Record<string, string> = {
  image_set: "主图套装",
  detail_page: "详情页",
  article: "图文包",
};

const QA_LABELS: Record<string, string> = {
  pending: "待质检",
  passed: "质检通过",
  failed: "质检未过",
  waived: "已豁免",
};

const inputClass =
  "h-9 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink outline-none placeholder:text-ink-dim focus:border-brand";

function statusChip(status: string): string {
  return STATUS_TONE[status] ?? STATUS_TONE.queued;
}

function itemStatusLabel(item: ProductBatchItem): string {
  return BATCH_ITEM_STATUS_LABELS[item.status] ?? item.status;
}

function deliverableText(item: ProductBatchItem): string {
  if (!item.deliverable_type) return "未生成";
  const label = DELIVERABLE_LABELS[item.deliverable_type] ?? item.deliverable_type;
  const status = item.deliverable_status === "ready" ? "已交付" : "草稿";
  const qa = QA_LABELS[item.deliverable_qa] ?? "";
  return [label, status, qa].filter(Boolean).join(" · ");
}

export function BatchProductionPanel({
  onOpenProduct,
}: {
  onOpenProduct: (productId: number) => void;
}) {
  const [products, setProducts] = useState<ProductListItem[]>([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [recipe, setRecipe] = useState<BatchRecipe>("main_images");
  const [platform, setPlatform] = useState(defaultBatchPlatform("main_images"));
  const [note, setNote] = useState("");
  const [selected, setSelected] = useState<number[]>([]);
  const [batch, setBatch] = useState<ProductBatch | null>(null);
  const [batchLoading, setBatchLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [retrying, setRetrying] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    listProducts({ limit: 200 })
      .then((rows) => {
        if (!cancelled) setProducts(rows);
      })
      .catch((cause) => {
        if (!cancelled) setError(errorMessage(cause));
      })
      .finally(() => {
        if (!cancelled) setProductsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchProductBatch()
      .then((data) => {
        if (!cancelled) setBatch(data.batch);
      })
      .catch((cause) => {
        if (!cancelled) setError(errorMessage(cause));
      })
      .finally(() => {
        if (!cancelled) setBatchLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const active = Boolean(
    batch && batch.items.some((item) => item.status === "queued" || item.status === "running"),
  );

  useEffect(() => {
    if (!batch || !active) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const data = await productBatchAction(batch.run_id, { action: "pump" });
        if (!cancelled) setBatch(data.batch);
      } catch (cause) {
        if (!cancelled) setError(errorMessage(cause));
      }
    }, 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [batch, active]);

  const platformOptions = useMemo(() => batchPlatformOptions(recipe), [recipe]);
  const summary = useMemo(
    () => (batch ? summarizeBatch(batch.items) : null),
    [batch],
  );
  const canExport = Boolean(
    batch && batch.items.some((item) => typeof item.deliverable_run_id === "number"),
  );

  function selectRecipe(next: BatchRecipe) {
    setRecipe(next);
    setPlatform(defaultBatchPlatform(next));
  }

  function toggleProduct(productId: number) {
    setError("");
    setSelected((current) => {
      if (current.includes(productId)) return current.filter((id) => id !== productId);
      if (current.length >= BATCH_MAX_ITEMS) {
        setError(`单次最多 ${BATCH_MAX_ITEMS} 个商品`);
        return current;
      }
      return [...current, productId];
    });
  }

  async function submit() {
    if (!selected.length) {
      setError("请选择至少 1 个商品");
      return;
    }
    setCreating(true);
    setError("");
    try {
      const data = await createProductBatch({
        recipe,
        platform,
        product_ids: selected,
        style_note: note,
      });
      setBatch(data.batch);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setCreating(false);
    }
  }

  async function pumpOnce() {
    if (!batch) return;
    setError("");
    try {
      const data = await productBatchAction(batch.run_id, { action: "pump" });
      setBatch(data.batch);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  async function retry(productId: number) {
    if (!batch) return;
    setRetrying(productId);
    setError("");
    try {
      const data = await productBatchAction(batch.run_id, {
        action: "retry",
        product_id: productId,
      });
      setBatch(data.batch);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRetrying(null);
    }
  }

  async function exportAll() {
    if (!batch) return;
    setExporting(true);
    setError("");
    try {
      await downloadFile(productBatchExportUrl(batch.run_id));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-[10px] border border-hairline p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[13px] font-medium text-ink-strong">1. 选择配方与渠道</p>
          <span className="text-[11px] text-ink-dim">{BATCH_RECIPE_META[recipe].paid_note}</span>
        </div>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          {BATCH_RECIPES.map((value) => {
            const meta = BATCH_RECIPE_META[value];
            const activeRecipe = recipe === value;
            return (
              <button
                key={value}
                type="button"
                onClick={() => selectRecipe(value)}
                className={cn(
                  "rounded-[8px] border px-3 py-2 text-left transition",
                  activeRecipe
                    ? "border-brand bg-brand-soft/60"
                    : "border-hairline hover:border-brand/60",
                )}
              >
                <span className="text-[12px] font-medium text-ink-strong">{meta.label}</span>
                <span className="mt-1 block text-[11px] leading-4 text-ink-dim">{meta.description}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-[200px_minmax(0,1fr)]">
          <select
            value={platform}
            onChange={(event) => setPlatform(event.target.value)}
            className={inputClass}
            aria-label="批量渠道"
          >
            {platformOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="统一风格 / 补充要求（选填，最多 500 字）"
            className={inputClass}
          />
        </div>
      </div>

      <div className="rounded-[10px] border border-hairline p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[13px] font-medium text-ink-strong">2. 选择商品</p>
          <span className="text-[11px] text-ink-dim">
            已选 {selected.length}/{BATCH_MAX_ITEMS}
          </span>
        </div>
        {productsLoading ? (
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {[0, 1, 2, 3].map((key) => (
              <Skeleton key={key} className="h-[42px] w-full" />
            ))}
          </div>
        ) : !products.length ? (
          <p className="mt-2 rounded-[8px] border border-dashed border-hairline px-3 py-4 text-center text-[12px] text-ink-dim">
            还没有商品，请先在商品工作台建档。
          </p>
        ) : (
          <div className="mt-2 grid max-h-[220px] gap-1.5 overflow-y-auto sm:grid-cols-2">
            {products.map((product) => {
              const checked = selected.includes(product.id);
              return (
                <label
                  key={product.id}
                  className={cn(
                    "flex cursor-pointer items-center gap-2 rounded-[8px] border px-2.5 py-1.5 transition",
                    checked ? "border-brand bg-brand-soft/40" : "border-hairline hover:bg-surface-muted",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleProduct(product.id)}
                    className="h-3.5 w-3.5 accent-[var(--brand)]"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] text-ink-strong">{product.title}</span>
                    <span className="block truncate text-[10px] text-ink-dim">
                      {[product.category, product.brand].filter(Boolean).join(" · ") || `#${product.id}`}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-ink-dim">
            批量只编排方案阶段，不自动调用出图服务；出图与渲染仍在商品工作台逐项确认扣点。
          </p>
          <Button
            type="button"
            variant="brand"
            size="md"
            onClick={() => void submit()}
            disabled={creating || !selected.length}
          >
            {creating ? "提交中…" : `提交 ${selected.length || ""} 个商品`}
          </Button>
        </div>
      </div>

      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-danger-soft bg-danger-soft/40 px-3 py-2">
          <p className="text-[12px] text-danger">{error}</p>
          {batch && active ? (
            <button
              type="button"
              onClick={() => void pumpOnce()}
              className="inline-flex h-6 items-center rounded-[6px] border border-danger/40 px-2 text-[10px] text-danger transition hover:bg-danger-soft"
            >
              继续推进
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="rounded-[10px] border border-hairline p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[13px] font-medium text-ink-strong">3. 队列与进度</p>
          <div className="flex flex-wrap items-center gap-2">
            {batch ? (
              <span className="text-[11px] text-ink-dim">
                批次 #{batch.run_id} · {batch.create_time ? formatTime(batch.create_time) : "刚刚"}
              </span>
            ) : null}
            {canExport && batch ? (
              <Button
                type="button"
                variant="soft"
                size="sm"
                onClick={() => void exportAll()}
                disabled={exporting}
              >
                {exporting ? "打包中…" : "导出整包"}
              </Button>
            ) : null}
          </div>
        </div>

        {batchLoading && !batch ? (
          <Skeleton className="mt-2 h-[140px] w-full" />
        ) : !batch ? (
          <p className="mt-2 rounded-[8px] border border-dashed border-hairline px-3 py-6 text-center text-[12px] text-ink-dim">
            还没有批量任务。选择配方与商品后提交，队列会逐个商品推进方案。
          </p>
        ) : (
          <>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className={cn("rounded-full px-2 py-0.5 text-[10px]", statusChip(batch.status))}>
                {batchStatusLabel(batch.status)}
              </span>
              <span className="rounded-full bg-surface-sunken px-2 py-0.5 text-[10px] text-ink-muted">
                {batch.recipe_label} · {batch.platform_label}
              </span>
              {summary ? (
                <span className="text-[11px] text-ink-dim">
                  共 {summary.total} · 成功 {summary.succeeded} · 失败 {summary.failed} · 进行中{" "}
                  {summary.running + summary.queued}
                </span>
              ) : null}
              {active ? (
                <span className="inline-flex items-center gap-1 text-[11px] text-brand-strong">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-brand" />
                  队列推进中…
                </span>
              ) : null}
            </div>

            {batch.style_note ? (
              <p className="mt-2 rounded-[8px] bg-surface-muted px-3 py-1.5 text-[11px] text-ink-muted">
                风格要求：{batch.style_note}
              </p>
            ) : null}

            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-left">
                <thead>
                  <tr className="text-[10px] text-ink-dim">
                    <th className="border-b border-hairline pb-1.5 pr-3 font-medium">商品</th>
                    <th className="border-b border-hairline pb-1.5 pr-3 font-medium">方案</th>
                    <th className="border-b border-hairline pb-1.5 pr-3 font-medium">出图进度</th>
                    <th className="border-b border-hairline pb-1.5 pr-3 font-medium">成品</th>
                    <th className="border-b border-hairline pb-1.5 pr-3 font-medium">状态</th>
                    <th className="border-b border-hairline pb-1.5 font-medium">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {batch.items.map((item) => (
                    <tr key={item.product_id} className="align-top">
                      <td className="border-b border-hairline py-2 pr-3">
                        <p className="max-w-[200px] truncate text-[12px] text-ink-strong">{item.title}</p>
                        <p className="text-[10px] text-ink-dim">#{item.product_id}</p>
                      </td>
                      <td className="border-b border-hairline py-2 pr-3 text-[11px] text-ink-muted">
                        {item.child_run_id ? `Run #${item.child_run_id}` : item.status === "failed" ? "—" : "等待"}
                      </td>
                      <td className="border-b border-hairline py-2 pr-3">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-sunken">
                            <div
                              className="h-full rounded-full bg-brand"
                              style={{ width: `${batchProgressPercent(item)}%` }}
                            />
                          </div>
                          <span className="text-[11px] text-ink-muted">
                            {item.images_total ? `${item.images_done}/${item.images_total}` : "—"}
                          </span>
                        </div>
                        {item.renders ? (
                          <p className="mt-0.5 text-[10px] text-ink-dim">成品图 {item.renders}</p>
                        ) : null}
                      </td>
                      <td className="border-b border-hairline py-2 pr-3 text-[11px] text-ink-muted">
                        {deliverableText(item)}
                      </td>
                      <td className="border-b border-hairline py-2 pr-3">
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[10px]",
                            statusChip(item.status),
                          )}
                          title={item.error || undefined}
                        >
                          {itemStatusLabel(item)}
                        </span>
                        {item.error ? (
                          <p className="mt-1 max-w-[180px] text-[10px] leading-4 text-danger">{item.error}</p>
                        ) : null}
                      </td>
                      <td className="border-b border-hairline py-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenProduct(item.product_id)}
                            className="inline-flex h-6 items-center rounded-[6px] border border-hairline px-2 text-[10px] text-ink-strong transition hover:border-brand hover:text-brand-strong"
                          >
                            打开
                          </button>
                          {item.status === "failed" ? (
                            <button
                              type="button"
                              onClick={() => void retry(item.product_id)}
                              disabled={retrying === item.product_id}
                              className="inline-flex h-6 items-center rounded-[6px] border border-warning/40 px-2 text-[10px] text-warning transition hover:bg-warning-soft disabled:opacity-60"
                            >
                              {retrying === item.product_id ? "重跑中…" : "单点重跑"}
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
