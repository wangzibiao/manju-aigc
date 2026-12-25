"use client";

import { useEffect, useState } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { assetUrl, errorMessage, formatTime } from "@/lib/api";
import { downloadFile } from "@/lib/api/client";
import {
  deliverableExportUrl,
  listProductDeliverables,
  type ProductDeliverableItem,
} from "@/lib/api/products";
import { qaStatusLabel } from "@/lib/image-qa";
import { cn } from "@/lib/utils";

const QA_TONE: Record<string, string> = {
  pending: "bg-surface-muted text-ink-muted",
  passed: "bg-success-soft text-success",
  failed: "bg-danger-soft text-danger",
  waived: "bg-warning-soft text-warning",
};

const TYPE_LABELS: Record<string, string> = {
  image_set: "主图套装",
  detail_page: "详情页长图",
  article: "图文包",
};

export function DeliverablesPanel({
  productId,
  version,
}: {
  productId: number;
  version: number;
}) {
  const [items, setItems] = useState<ProductDeliverableItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 切换商品后重置加载态
    setLoading(true);
    setError("");
    listProductDeliverables(productId)
      .then((data) => {
        if (!cancelled) setItems(data.items);
      })
      .catch((cause) => {
        if (!cancelled) setError(errorMessage(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [productId, version]);

  async function download(id: number, runId: number, type: "main" | "detail" | "article") {
    setDownloading(id);
    setError("");
    try {
      await downloadFile(deliverableExportUrl(productId, runId, type));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setDownloading(null);
    }
  }

  return (
    <div>
      <div className="flex items-center justify-between">
        <p className="text-[13px] font-medium text-ink-strong">成品交付</p>
        <span className="text-[11px] text-ink-dim">
          {loading ? "加载中…" : `共 ${items.length} 套`}
        </span>
      </div>

      {error ? (
        <p className="mt-2 rounded-[8px] border border-danger-soft bg-danger-soft/40 px-3 py-2 text-[12px] text-danger">
          {error}
        </p>
      ) : loading && !items.length ? (
        <Skeleton className="mt-2 h-[96px] w-full" />
      ) : !items.length ? (
        <p className="mt-2 rounded-[8px] border border-dashed border-hairline px-3 py-5 text-center text-[12px] text-ink-dim">
          完成主图套装、详情页或图文包并运行自动 QA 后，成品会出现在这里，可整套导出 ZIP。
        </p>
      ) : (
        <ul className="mt-2 space-y-2">
          {items.map((item) => {
            const thumbs = item.assets.slice(0, 6);
            const extra = item.assets.length - thumbs.length;
            const type =
              item.type === "detail_page" ? "detail" : item.type === "article" ? "article" : "main";
            return (
              <li key={item.id} className="rounded-[10px] border border-hairline p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-surface-sunken px-2 py-0.5 text-[10px] text-ink-muted">
                    {TYPE_LABELS[item.type] ?? item.type}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-ink-strong">
                    {item.title || `成品 #${item.id}`}
                  </span>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[10px]",
                      QA_TONE[item.qa_status] ?? QA_TONE.pending,
                    )}
                  >
                    {qaStatusLabel(item.qa_status)}
                  </span>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[10px]",
                      item.status === "ready"
                        ? "bg-success-soft text-success"
                        : "bg-surface-muted text-ink-muted",
                    )}
                  >
                    {item.status === "ready" ? "已确认交付" : "草稿"}
                  </span>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <span className="text-[11px] text-ink-dim">
                    {item.assets.length}/{item.expected_items || item.assets.length} 张
                    {item.renders.length ? ` · 长图 ${item.renders.length} 版` : ""} · 更新于{" "}
                    {formatTime(item.update_time)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void download(item.id, item.run_id, type)}
                    disabled={downloading === item.id}
                    className="ml-auto inline-flex h-7 items-center rounded-[6px] border border-hairline bg-surface px-2.5 text-[11px] text-ink-strong transition hover:border-brand hover:text-brand-strong disabled:opacity-60"
                  >
                    {downloading === item.id ? "打包中…" : "导出 ZIP"}
                  </button>
                </div>

                {thumbs.length ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {thumbs.map((asset) => (
                      <a
                        key={`${item.id}-${asset.url}`}
                        href={assetUrl(asset.url)}
                        target="_blank"
                        rel="noreferrer"
                        title="查看原图"
                        className="h-12 w-12 overflow-hidden rounded-[6px] border border-hairline bg-surface-muted"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={assetUrl(asset.url)}
                          alt={asset.key || "成品图"}
                          className="h-full w-full object-cover"
                        />
                      </a>
                    ))}
                    {extra > 0 ? (
                      <span className="grid h-12 w-12 place-items-center rounded-[6px] bg-surface-muted text-[10px] text-ink-dim">
                        +{extra}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
