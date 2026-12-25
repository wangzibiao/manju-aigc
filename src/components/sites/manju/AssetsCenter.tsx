"use client";

import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";
import { ErrorState } from "@/components/ui/error-state";
import { Modal } from "@/components/ui/modal";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import {
  assetUrl,
  downloadGenerationAsset,
  errorMessage,
  formatTime,
  generationRecords,
  type GenerationAsset,
  type GenerationRecord,
} from "@/lib/api";
import { vendorLabelForProvider } from "@/lib/provider-labels";
import { cn } from "@/lib/utils";
import { useAuth } from "./providers";

type AssetKind = "image" | "video" | "audio";

type AssetItem = {
  key: string;
  recordId: number;
  index: number;
  kind: AssetKind;
  url: string;
  mime: string;
  fileName: string;
  prompt: string;
  provider: string;
  createTime: number;
};

const KIND_TABS: { value: "" | AssetKind; label: string }[] = [
  { value: "", label: "全部" },
  { value: "image", label: "图片" },
  { value: "video", label: "视频" },
  { value: "audio", label: "音频" },
];

const KIND_LABELS: Record<AssetKind, string> = {
  image: "图片",
  video: "视频",
  audio: "音频",
};

function assetKind(asset: GenerationAsset, recordType: string): AssetKind {
  const mime = (asset.mime || "").toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  const name = `${asset.file_name || ""} ${asset.url || ""}`.toLowerCase();
  if (/\.(mp3|wav|m4a|aac|ogg)(\?|$)/.test(name)) return "audio";
  if (/\.(mp4|webm|mov|m3u8)(\?|$)/.test(name)) return "video";
  if (/\.(png|jpe?g|webp|gif|bmp)(\?|$)/.test(name)) return "image";
  return recordType === "video" ? "video" : "image";
}

function fileNameOf(asset: GenerationAsset, fallback: string): string {
  if (asset.file_name) return asset.file_name;
  const url = (asset.url || "").split("?")[0];
  const segment = url.split("/").pop();
  return segment || fallback;
}

export function AssetsCenter() {
  const { user, ready, openLogin } = useAuth();
  const { toast } = useToast();

  const [records, setRecords] = useState<GenerationRecord[]>([]);
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [kind, setKind] = useState<"" | AssetKind>("");
  const [keyword, setKeyword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<AssetItem | null>(null);
  const [downloading, setDownloading] = useState("");

  useEffect(() => {
    setPage(1);
  }, [kind]);

  useEffect(() => {
    if (!ready) return;
    if (!user) {
      setRecords([]);
      setTotalPages(1);
      return;
    }
    setLoading(true);
    setError("");
    const serverType = kind === "image" || kind === "video" ? kind : "";
    void generationRecords(page, 12, serverType)
      .then((data) => {
        setTotalPages(data.total_pages || 1);
        setRecords((prev) => (page === 1 ? data.list : prev.concat(data.list)));
      })
      .catch((fetchError) => setError(errorMessage(fetchError)))
      .finally(() => setLoading(false));
  }, [ready, user, page, kind, version]);

  const allAssets = useMemo(() => {
    const list: AssetItem[] = [];
    records.forEach((record) => {
      record.assets?.forEach((asset, index) => {
        if (!asset.url && !asset.local_url) return;
        list.push({
          key: `${record.id}-${index}`,
          recordId: record.id,
          index,
          kind: assetKind(asset, record.type),
          url: asset.url || asset.local_url || "",
          mime: asset.mime || "",
          fileName: fileNameOf(asset, `${record.type}_${record.id}_${index + 1}`),
          prompt: record.prompt || "",
          provider: [
            record.api_vendor || vendorLabelForProvider(record.provider || ""),
            record.api_config_name,
          ]
            .filter(Boolean)
            .join(" · "),
          createTime: record.create_time,
        });
      });
    });
    return list;
  }, [records]);

  const assets = useMemo(() => {
    const term = keyword.trim().toLowerCase();
    return allAssets.filter((asset) => {
      if (kind && asset.kind !== kind) return false;
      if (!term) return true;
      return `${asset.fileName} ${asset.prompt} ${asset.provider}`.toLowerCase().includes(term);
    });
  }, [allAssets, kind, keyword]);

  const counts = useMemo(() => {
    const result: Record<AssetKind, number> = { image: 0, video: 0, audio: 0 };
    allAssets.forEach((asset) => {
      result[asset.kind] += 1;
    });
    return result;
  }, [allAssets]);

  async function handleDownload(asset: AssetItem) {
    setDownloading(asset.key);
    try {
      await downloadGenerationAsset(asset.recordId, asset.index);
    } catch (downloadError) {
      toast({ tone: "error", title: "下载失败", description: errorMessage(downloadError) });
    } finally {
      setDownloading("");
    }
  }

  return (
    <section className="rounded-[14px] border border-hairline bg-surface p-5 sm:p-7">
      <div>
        <h1 className="text-[20px] font-semibold text-ink-strong">资产中心</h1>
        <p className="mt-1 text-[13px] text-ink-muted">统一管理生成产出的图片、视频与音频，支持筛选、预览与下载。</p>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="资产类型">
          {KIND_TABS.map((item) => (
            <button
              key={item.value || "all"}
              type="button"
              role="tab"
              aria-selected={kind === item.value}
              onClick={() => setKind(item.value)}
              className={cn(
                "rounded-[8px] px-3 py-1.5 text-[12px] transition",
                kind === item.value
                  ? "bg-brand-soft font-medium text-brand-strong"
                  : "bg-surface-muted text-ink-muted",
              )}
            >
              {item.label}
              {item.value ? ` ${counts[item.value]}` : ` ${allAssets.length}`}
            </button>
          ))}
        </div>
        <input
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder="搜索文件名、提示词或模型"
          className="h-9 w-full min-w-0 rounded-[8px] border border-hairline bg-surface px-3 text-[12px] text-ink outline-none placeholder:text-ink-dim focus:border-brand sm:w-auto sm:flex-1 sm:max-w-[260px]"
        />
      </div>

      {error && !records.length ? (
        <ErrorState
          className="mt-6"
          title="资产加载失败"
          description={error}
          onRetry={() => setVersion((value) => value + 1)}
        />
      ) : !ready || (loading && page === 1) ? (
        <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((item) => (
            <Skeleton key={item} className="h-[220px] w-full" />
          ))}
        </div>
      ) : !user ? (
        <Empty
          className="mt-6"
          title="登录后查看资产"
          description="生成产生的图片、视频与音频会汇总到这里，登录后可筛选、预览与下载。"
          action={
            <Button type="button" variant="brand" size="md" onClick={() => openLogin()}>
              登录 / 注册
            </Button>
          }
        />
      ) : !allAssets.length && !loading ? (
        <Empty
          className="mt-6"
          title="暂无资产"
          description="完成一次图片或视频生成后，产出会自动汇总到这里。"
        />
      ) : !assets.length ? (
        <Empty
          className="mt-6"
          title="没有匹配的资产"
          description="试试切换类型或清空关键词。"
          action={
            <Button
              type="button"
              variant="soft"
              size="md"
              onClick={() => {
                setKind("");
                setKeyword("");
              }}
            >
              清空筛选
            </Button>
          }
        />
      ) : (
        <>
          <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {assets.map((asset) => (
              <article
                key={asset.key}
                className="group flex flex-col overflow-hidden rounded-[12px] border border-hairline bg-surface"
              >
                <button
                  type="button"
                  onClick={() => setPreview(asset)}
                  aria-label={`预览 ${asset.fileName}`}
                  className="relative block aspect-[16/9] w-full overflow-hidden bg-surface-muted"
                >
                  {asset.kind === "image" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={assetUrl(asset.url)}
                      alt={asset.fileName}
                      className="h-full w-full object-cover transition group-hover:scale-[1.02]"
                    />
                  ) : asset.kind === "video" ? (
                    <>
                      <video src={assetUrl(asset.url)} preload="metadata" muted className="h-full w-full object-cover" />
                      <span className="absolute inset-0 grid place-items-center bg-black/10 text-[26px] text-white">
                        ▶
                      </span>
                    </>
                  ) : (
                    <span className="flex h-full items-center justify-center text-[30px] text-brand">♪</span>
                  )}
                  <span className="absolute left-2 top-2 rounded-full bg-black/55 px-2 py-0.5 text-[10px] text-white">
                    {KIND_LABELS[asset.kind]}
                  </span>
                </button>
                <div className="flex flex-1 flex-col p-4">
                  <p className="truncate text-[13px] font-medium text-ink-strong" title={asset.fileName}>
                    {asset.fileName}
                  </p>
                  <p className="mt-1 line-clamp-2 min-h-[32px] text-[11px] leading-4 text-ink-dim">
                    {asset.prompt || "无提示词"}
                  </p>
                  <div className="mt-auto flex items-center justify-between pt-3 text-[11px] text-ink-dim">
                    <span>
                      {asset.provider ? `${asset.provider} · ` : ""}
                      {formatTime(asset.createTime)}
                    </span>
                    <div className="flex items-center gap-3 text-[12px]">
                      <button
                        type="button"
                        onClick={() => setPreview(asset)}
                        className="text-brand transition hover:text-brand-strong"
                      >
                        预览
                      </button>
                      <button
                        type="button"
                        disabled={downloading === asset.key}
                        onClick={() => void handleDownload(asset)}
                        className="text-ink-muted transition hover:text-brand disabled:opacity-50"
                      >
                        {downloading === asset.key ? "下载中…" : "下载"}
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </div>

          {page < totalPages ? (
            <div className="mt-5 flex justify-center">
              <Button
                type="button"
                variant="outline"
                size="lg"
                disabled={loading}
                onClick={() => setPage((value) => value + 1)}
              >
                {loading ? "加载中…" : "加载更多"}
              </Button>
            </div>
          ) : null}
        </>
      )}

      <Modal
        open={Boolean(preview)}
        onClose={() => setPreview(null)}
        title={preview ? KIND_LABELS[preview.kind] : "预览"}
        description={preview?.fileName}
        size="lg"
        footer={
          preview ? (
            <>
              <Button type="button" variant="outline" size="lg" onClick={() => setPreview(null)}>
                关闭
              </Button>
              <Button
                type="button"
                variant="brand"
                size="lg"
                disabled={downloading === preview.key}
                onClick={() => void handleDownload(preview)}
              >
                {downloading === preview.key ? "下载中…" : "下载"}
              </Button>
            </>
          ) : null
        }
      >
        {preview ? (
          <div className="overflow-hidden rounded-[10px] border border-hairline bg-black">
            {preview.kind === "image" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={assetUrl(preview.url)} alt={preview.fileName} className="max-h-[60vh] w-full object-contain" />
            ) : preview.kind === "video" ? (
              <video src={assetUrl(preview.url)} controls autoPlay className="max-h-[60vh] w-full" />
            ) : (
              <div className="flex flex-col items-center gap-4 p-8">
                <span className="text-[36px] text-white">♪</span>
                <audio src={assetUrl(preview.url)} controls className="w-full" />
              </div>
            )}
          </div>
        ) : null}
        {preview?.prompt ? (
          <p className="mt-3 whitespace-pre-wrap text-[12px] leading-5 text-ink-muted">{preview.prompt}</p>
        ) : null}
      </Modal>
    </section>
  );
}
