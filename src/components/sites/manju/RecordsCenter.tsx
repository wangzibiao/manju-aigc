"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";
import { ErrorState } from "@/components/ui/error-state";
import { Modal } from "@/components/ui/modal";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import {
  assetUrl,
  createGeneration,
  deleteGeneration,
  downloadGenerationAsset,
  errorMessage,
  formatTime,
  generationRecords,
  reverseRecord,
  reverseRecords,
  reverseUrl,
  type GenerationRecord,
  type ReverseTask,
} from "@/lib/api";
import { vendorLabelForProvider } from "@/lib/provider-labels";
import { cn } from "@/lib/utils";
import { InsightView } from "./InsightView";
import { ResultView } from "./ResultView";
import { useAuth } from "./providers";

type Tab = "reverse" | "generation";

type StatusKey = "" | "success" | "pending" | "failed";

const PAGE_SIZE = 10;

const STATUS_OPTIONS: { value: StatusKey; label: string }[] = [
  { value: "", label: "全部状态" },
  { value: "success", label: "已完成" },
  { value: "pending", label: "处理中" },
  { value: "failed", label: "失败" },
];

const OPERATION_OPTIONS: { value: string; label: string }[] = [
  { value: "video_script_reverse", label: "视频文案提取" },
  { value: "talking_video_reverse", label: "口播复刻" },
  { value: "dance_action_reverse", label: "舞蹈动作" },
  { value: "drama_script_reverse", label: "短剧反推" },
  { value: "commerce_video_reverse", label: "带货视频" },
  { value: "link_extract", label: "链接解析" },
  { value: "image_prompt", label: "图片提示词" },
  { value: "image_extract", label: "图片解析" },
  { value: "video_prompt", label: "视频提示词" },
  { value: "video_extract", label: "视频解析" },
  { value: "audio_extract", label: "音频转文案" },
  { value: "rewrite", label: "文案改写" },
  { value: "commerce_script", label: "电商脚本" },
  { value: "seeding_article", label: "种草文章" },
  { value: "file_extract", label: "文件解析" },
  { value: "project_image_analysis", label: "图片分析" },
];

const OPERATION_LABELS: Record<string, string> = Object.fromEntries(
  OPERATION_OPTIONS.map((item) => [item.value, item.label]),
);

const MEDIA_TYPES = ["video", "image", "audio", "text"] as const;

function toMediaType(value: string): (typeof MEDIA_TYPES)[number] {
  return (MEDIA_TYPES as readonly string[]).includes(value)
    ? (value as (typeof MEDIA_TYPES)[number])
    : "video";
}

function statusKey(status: string): Exclude<StatusKey, ""> {
  if (status === "success" || status === "succeeded") return "success";
  if (status === "failed" || status === "error" || status === "expired") return "failed";
  return "pending";
}

function statusTone(status: string): string {
  const key = statusKey(status);
  if (key === "success") return "bg-success-soft text-success";
  if (key === "failed") return "bg-danger-soft text-danger";
  return "bg-warning-soft text-warning";
}

function statusLabel(status: string): string {
  const map: Record<string, string> = {
    success: "已完成",
    succeeded: "已完成",
    failed: "失败",
    error: "失败",
    pending: "排队中",
    processing: "处理中",
    queued: "排队中",
    cancelled: "已取消",
    canceled: "已取消",
    expired: "已超时",
  };
  return map[status] || status || "未知";
}

function optionString(options: Record<string, unknown>, key: string): string {
  const value = options[key];
  return typeof value === "string" ? value : "";
}

function optionNumber(options: Record<string, unknown>, key: string): number | undefined {
  const value = options[key];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function generationMeta(item: GenerationRecord): string[] {
  const parts: string[] = [];
  const vendor = item.api_vendor || vendorLabelForProvider(item.provider || "");
  if (vendor) parts.push(item.api_config_name ? `${vendor} · ${item.api_config_name}` : vendor);
  if (item.model) parts.push(item.model);
  const ratio = optionString(item.options, "aspect_ratio");
  if (ratio) parts.push(ratio);
  const resolution = optionString(item.options, "resolution");
  if (resolution) parts.push(resolution);
  const duration = optionNumber(item.options, "duration");
  if (duration) parts.push(`${duration} 秒`);
  if (typeof item.cost === "number") parts.push(`${item.cost} 点`);
  return parts;
}

function recordMatchesKeyword(text: string, keyword: string): boolean {
  return text.toLowerCase().includes(keyword.toLowerCase());
}

function normalizeStatus(value?: string): StatusKey {
  return value === "success" || value === "pending" || value === "failed" ? value : "";
}

function normalizeGenerationType(value?: string): "" | "video" | "image" {
  return value === "video" || value === "image" ? value : "";
}

type RecordsPanelProps = {
  initialTab?: string;
  initialStatus?: string;
  initialOperation?: string;
  initialGenerationType?: string;
  initialKeyword?: string;
  initialPage?: number;
};

export function RecordsPanel({
  initialTab = "reverse",
  initialStatus = "",
  initialOperation = "",
  initialGenerationType = "",
  initialKeyword = "",
  initialPage = 1,
}: RecordsPanelProps) {
  const { user, ready, openLogin, refreshUser } = useAuth();
  const { toast } = useToast();

  const [tab, setTab] = useState<Tab>(initialTab === "generation" ? "generation" : "reverse");
  const [page, setPage] = useState(Math.max(1, Math.floor(initialPage) || 1));
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [reverseList, setReverseList] = useState<ReverseTask[]>([]);
  const [generationList, setGenerationList] = useState<GenerationRecord[]>([]);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  const [status, setStatus] = useState<StatusKey>(normalizeStatus(initialStatus));
  const [keyword, setKeyword] = useState(initialKeyword);
  const [operation, setOperation] = useState(
    initialOperation && OPERATION_LABELS[initialOperation] ? initialOperation : "",
  );
  const [generationType, setGenerationType] = useState<"" | "video" | "image">(
    normalizeGenerationType(initialGenerationType),
  );

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [reverseDetail, setReverseDetail] = useState<ReverseTask | null>(null);
  const [retryingId, setRetryingId] = useState<number | null>(null);

  const syncedRef = useRef(false);
  const pageResetRef = useRef(false);

  useEffect(() => {
    setTab(initialTab === "generation" ? "generation" : "reverse");
  }, [initialTab]);

  useEffect(() => {
    if (!pageResetRef.current) {
      pageResetRef.current = true;
      return;
    }
    setPage(1);
  }, [tab, operation, generationType]);

  useEffect(() => {
    if (!syncedRef.current) {
      syncedRef.current = true;
      return;
    }
    const query = new URLSearchParams();
    if (status) query.set("status", status);
    if (keyword.trim()) query.set("keyword", keyword.trim());
    if (operation) query.set("operation", operation);
    if (generationType) query.set("generation_type", generationType);
    if (page > 1) query.set("page", String(page));
    const suffix = query.toString();
    const basePath = tab === "generation" ? "/console/records/generation" : "/console/records";
    window.history.replaceState(null, "", `${basePath}${suffix ? `?${suffix}` : ""}`);
  }, [tab, status, keyword, operation, generationType, page]);

  useEffect(() => {
    if (!ready) return;
    if (!user) {
      setReverseList([]);
      setGenerationList([]);
      setTotalPages(1);
      setTotalCount(0);
      return;
    }
    setLoading(true);
    setError("");
    const request =
      tab === "reverse"
        ? reverseRecords(page, PAGE_SIZE, operation).then((data) => {
            setReverseList(data.list);
            setTotalPages(data.total_pages || 1);
            setTotalCount(data.total ?? data.list.length);
          })
        : generationRecords(page, PAGE_SIZE, generationType).then((data) => {
            setGenerationList(data.list);
            setTotalPages(data.total_pages || 1);
            setTotalCount(data.total ?? data.list.length);
          });
    void request
      .catch((fetchError) => setError(errorMessage(fetchError)))
      .finally(() => setLoading(false));
  }, [tab, page, version, operation, generationType, user, ready]);

  const pendingCount = useMemo(
    () =>
      tab === "generation"
        ? generationList.filter((item) => statusKey(item.state) === "pending").length
        : reverseList.filter((item) => statusKey(item.status) === "pending").length,
    [tab, generationList, reverseList],
  );

  useEffect(() => {
    if (!ready || !user || !pendingCount) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      const request =
        tab === "reverse"
          ? reverseRecords(page, PAGE_SIZE, operation).then((data) => {
              if (!cancelled) setReverseList(data.list);
            })
          : generationRecords(page, PAGE_SIZE, generationType).then((data) => {
              if (!cancelled) setGenerationList(data.list);
            });
      void request.catch(() => {});
    }, 8000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [ready, user, pendingCount, tab, page, operation, generationType]);

  const reload = () => setVersion((value) => value + 1);

  const reverseVisible = useMemo(
    () =>
      reverseList.filter((item) => {
        if (status && statusKey(item.status) !== status) return false;
        if (!keyword.trim()) return true;
        const text = `${item.source_url} ${item.source_file} ${item.prompt}`;
        return recordMatchesKeyword(text, keyword.trim());
      }),
    [reverseList, status, keyword],
  );

  const generationVisible = useMemo(
    () =>
      generationList.filter((item) => {
        if (status && statusKey(item.state) !== status) return false;
        if (!keyword.trim()) return true;
        return recordMatchesKeyword(`${item.prompt} ${item.message}`, keyword.trim());
      }),
    [generationList, status, keyword],
  );

  const filtered = tab === "reverse" ? reverseVisible.length : generationVisible.length;
  const listed = tab === "reverse" ? reverseList.length : generationList.length;
  const hasFilter = Boolean(status || keyword.trim() || operation || generationType);

  function resetFilters() {
    setStatus("");
    setKeyword("");
    setOperation("");
    setGenerationType("");
  }

  async function openReverseDetail(id: number) {
    setDetailOpen(true);
    setDetailLoading(true);
    setDetailError("");
    setReverseDetail(null);
    try {
      setReverseDetail(await reverseRecord(id));
    } catch (fetchError) {
      setDetailError(errorMessage(fetchError));
    } finally {
      setDetailLoading(false);
    }
  }

  async function retryReverse(item: ReverseTask) {
    if (!item.source_url) {
      toast({ tone: "warning", title: "该记录来自本地上传", description: "上传文件无法复用，请在工具页重新上传后再解析。" });
      return;
    }
    setRetryingId(item.id);
    try {
      await reverseUrl({
        url: item.source_url,
        operation: item.operation,
        platform: item.platform,
        mediaType: toMediaType(item.media_type),
      });
      toast({ tone: "success", title: "已重新提交解析任务", description: "新任务会出现在列表顶部，消耗点数以实际结算为准。" });
      void refreshUser();
      reload();
    } catch (retryError) {
      toast({ tone: "error", title: "重新提交失败", description: errorMessage(retryError) });
    } finally {
      setRetryingId(null);
    }
  }

  async function retryGeneration(item: GenerationRecord) {
    setRetryingId(item.id);
    try {
      await createGeneration({
        type: item.type,
        prompt: item.prompt,
        aspectRatio: optionString(item.options, "aspect_ratio") || undefined,
        duration: optionNumber(item.options, "duration"),
        resolution: optionString(item.options, "resolution") || undefined,
        provider: item.provider || undefined,
        videoStyle: optionString(item.options, "video_style") || undefined,
        referenceUrl: item.reference_urls?.[0] || undefined,
      });
      toast({ tone: "success", title: "已重新提交生成任务", description: "新任务会出现在列表顶部，消耗点数以实际结算为准。" });
      void refreshUser();
      reload();
    } catch (retryError) {
      toast({ tone: "error", title: "重新提交失败", description: errorMessage(retryError) });
    } finally {
      setRetryingId(null);
    }
  }

  async function removeGeneration(id: number) {
    if (!window.confirm("确定删除这条生成记录吗？")) return;
    try {
      await deleteGeneration(id);
      setGenerationList((list) => list.filter((item) => item.id !== id));
      toast({ tone: "success", title: "记录已删除" });
    } catch (fetchError) {
      toast({ tone: "error", title: "删除失败", description: errorMessage(fetchError) });
    }
  }

  return (
    <section className="rounded-[14px] border border-hairline bg-surface p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-ink-strong">
            {tab === "generation" ? "生成记录" : "解析记录"}
          </h1>
          <p className="mt-1 text-[13px] text-ink-muted">
            {tab === "generation"
              ? "查看视频与图片生成记录，支持筛选、详情、下载与重新生成。"
              : "查看解析记录，支持筛选、详情与重新提交。"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={tab === "generation" ? "/console/tools/generate_video" : "/console/tools/video_script_reverse"}
            className="rounded-[8px] border border-hairline px-3.5 py-1.5 text-[12px] text-ink-muted transition hover:border-brand/40 hover:text-brand"
          >
            去创作
          </Link>
          <Button type="button" variant="outline" size="md" onClick={reload} disabled={loading || !user}>
            {loading ? "刷新中…" : "刷新"}
          </Button>
          <div className="flex gap-2" role="tablist" aria-label="记录类型">
            {(["reverse", "generation"] as const).map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={tab === item}
                onClick={() => setTab(item)}
                className={cn(
                  "rounded-[8px] px-3.5 py-1.5 text-[12px] transition",
                  tab === item ? "bg-brand-soft font-medium text-brand-strong" : "bg-surface-muted text-ink-muted",
                )}
              >
                {item === "reverse" ? "解析记录" : "生成记录"}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-5 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-[160px_180px_1fr_auto]">
        <label className="text-[12px] text-ink-muted">
          状态
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value as StatusKey)}
            className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
          >
            {STATUS_OPTIONS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>

        {tab === "reverse" ? (
          <label className="text-[12px] text-ink-muted">
            任务类型
            <select
              value={operation}
              onChange={(event) => setOperation(event.target.value)}
              className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
            >
              <option value="">全部类型</option>
              {OPERATION_OPTIONS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label className="text-[12px] text-ink-muted">
            生成类型
            <select
              value={generationType}
              onChange={(event) => setGenerationType(event.target.value as "" | "video" | "image")}
              className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
            >
              <option value="">全部</option>
              <option value="video">视频生成</option>
              <option value="image">图片生成</option>
            </select>
          </label>
        )}

        <label className="text-[12px] text-ink-muted">
          关键词
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索链接、提示词或结果说明"
            className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[12px] text-ink outline-none placeholder:text-ink-dim focus:border-brand"
          />
        </label>

        <div className="flex items-end">
          <Button type="button" variant="outline" size="lg" onClick={resetFilters} disabled={!hasFilter}>
            重置
          </Button>
        </div>
      </div>

      {user && !loading && listed > 0 ? (
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-dim">
          <span>
            本页 {listed} 条 · 共 {totalCount} 条
          </span>
          {pendingCount ? <span>· {pendingCount} 条处理中，列表每 8 秒自动刷新</span> : null}
        </div>
      ) : null}

      {error && listed === 0 ? (
        <ErrorState
          className="mt-6"
          title="记录加载失败"
          description={error}
          onRetry={reload}
        />
      ) : !ready || loading ? (
        <div className="mt-6 space-y-2.5">
          {[0, 1, 2].map((item) => (
            <Skeleton key={item} className="h-[92px] w-full" />
          ))}
        </div>
      ) : !user ? (
        <Empty
          className="mt-6"
          title="登录后查看任务记录"
          description="解析与生成任务会保存在你的账号下，登录后可筛选、查看详情与重新提交。"
          action={
            <Button type="button" variant="brand" size="md" onClick={() => openLogin()}>
              登录 / 注册
            </Button>
          }
        />
      ) : listed === 0 ? (
        <Empty
          className="mt-6"
          title={tab === "reverse" ? "暂无解析记录" : "暂无生成记录"}
          description={
            tab === "reverse"
              ? "提交一次解析任务后，记录会出现在这里。"
              : "提交一次视频或图片生成任务后，记录会出现在这里。"
          }
          action={
            <Link
              href={tab === "reverse" ? "/console/tools/video_script_reverse" : "/console/tools/generate_video"}
              className="inline-flex h-10 items-center justify-center rounded-[10px] bg-brand-soft px-4 text-sm font-medium text-brand-strong"
            >
              {tab === "reverse" ? "去解析内容" : "去生成视频"}
            </Link>
          }
        />
      ) : filtered === 0 ? (
        <Empty
          className="mt-6"
          title="当前筛选下没有记录"
          description="试试更换状态、任务类型或清空关键词。"
          action={
            <Button type="button" variant="soft" size="md" onClick={resetFilters}>
              清空筛选
            </Button>
          }
        />
      ) : (
        <div className="mt-5 space-y-3">
          {tab === "reverse"
            ? reverseVisible.map((item) => (
                <article key={item.id} className="rounded-[10px] border border-hairline p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={cn("rounded-full px-2.5 py-0.5 text-[10px]", statusTone(item.status))}>
                        {statusLabel(item.status)}
                      </span>
                      <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-[10px] text-ink-muted">
                        {OPERATION_LABELS[item.operation] || item.operation || "解析"}
                      </span>
                      <span className="text-[11px] text-ink-dim">{formatTime(item.create_time)}</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => void openReverseDetail(item.id)}
                        className="text-[12px] text-brand hover:text-brand-strong"
                      >
                        详情
                      </button>
                      <button
                        type="button"
                        disabled={retryingId === item.id}
                        onClick={() => void retryReverse(item)}
                        className="text-[12px] text-ink-muted transition hover:text-brand disabled:opacity-50"
                      >
                        {retryingId === item.id ? "提交中…" : "重新解析"}
                      </button>
                    </div>
                  </div>
                  <p className="mt-2 truncate text-[12px] text-ink-muted">
                    {item.source_url || item.source_file || (item.prompt ? item.prompt.slice(0, 80) : "无来源信息")}
                  </p>
                  {item.prompt ? (
                    <p className="mt-1 line-clamp-2 text-[12px] leading-5 text-ink-dim">{item.prompt}</p>
                  ) : null}
                </article>
              ))
            : generationVisible.map((item) => (
                <article key={item.id} className="rounded-[10px] border border-hairline p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={cn("rounded-full px-2.5 py-0.5 text-[10px]", statusTone(item.state))}>
                        {statusLabel(item.state)}
                      </span>
                      <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-[10px] text-ink-muted">
                        {item.type === "video" ? "视频生成" : "图片生成"}
                      </span>
                      <span className="text-[11px] text-ink-dim">{formatTime(item.create_time)}</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <Link
                        href={`/console/records/generation/${item.id}`}
                        className="text-[12px] text-brand hover:text-brand-strong"
                      >
                        详情
                      </Link>
                      <button
                        type="button"
                        disabled={retryingId === item.id}
                        onClick={() => void retryGeneration(item)}
                        className="text-[12px] text-ink-muted transition hover:text-brand disabled:opacity-50"
                      >
                        {retryingId === item.id ? "提交中…" : "重新生成"}
                      </button>
                      {item.assets?.length ? (
                        <button
                          type="button"
                          onClick={() => void downloadGenerationAsset(item.id, 0)}
                          className="text-[12px] text-ink-muted transition hover:text-brand"
                        >
                          下载
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => void removeGeneration(item.id)}
                        className="text-[12px] text-ink-dim transition hover:text-danger"
                      >
                        删除
                      </button>
                    </div>
                  </div>
                  <p className="mt-2 line-clamp-2 text-[12px] leading-5 text-ink-muted">{item.prompt}</p>
                  {generationMeta(item).length ? (
                    <p className="mt-1 text-[11px] text-ink-dim">{generationMeta(item).join(" · ")}</p>
                  ) : null}
                  {statusKey(item.state) === "pending" ? (
                    <div className="mt-2">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-sunken">
                        <div
                          className="h-full rounded-full bg-brand transition-all duration-500"
                          style={{ width: `${Math.max(4, Math.min(100, item.progress || 0))}%` }}
                        />
                      </div>
                      <p className="mt-1 text-[11px] text-ink-dim">
                        处理中{item.progress ? ` · ${item.progress}%` : ""}
                      </p>
                    </div>
                  ) : null}
                  {item.assets?.length ? (
                    <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                      {item.assets.slice(0, 4).map((asset, index) =>
                        item.type === "video" ? (
                          <video
                            key={`${asset.url}-${index}`}
                            src={assetUrl(asset.url)}
                            className="h-20 w-32 shrink-0 rounded-[6px] bg-black object-cover"
                          />
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            key={`${asset.url}-${index}`}
                            src={assetUrl(asset.url)}
                            alt={`结果 ${index + 1}`}
                            className="h-20 w-20 shrink-0 rounded-[6px] object-cover"
                          />
                        ),
                      )}
                    </div>
                  ) : statusKey(item.state) === "pending" ? (
                    <p className="mt-2 text-[11px] text-ink-dim">素材生成中，完成后列表会自动刷新。</p>
                  ) : null}
                  {item.message ? (
                    <p
                      className={cn(
                        "mt-2 text-[11px]",
                        statusKey(item.state) === "failed" ? "text-danger" : "text-ink-dim",
                      )}
                    >
                      {item.message}
                    </p>
                  ) : null}
                </article>
              ))}
        </div>
      )}

      {user && totalPages > 1 ? (
        <div className="mt-5 flex items-center justify-center gap-3 text-[12px] text-ink-muted">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((value) => Math.max(1, value - 1))}
            className="rounded-[6px] border border-hairline px-3 py-1.5 disabled:opacity-40"
          >
            上一页
          </button>
          <span>
            {page} / {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
            className="rounded-[6px] border border-hairline px-3 py-1.5 disabled:opacity-40"
          >
            下一页
          </button>
        </div>
      ) : null}

      <Modal
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        title="解析详情"
        description={
          reverseDetail
            ? `${OPERATION_LABELS[reverseDetail.operation] || reverseDetail.operation} · ${formatTime(reverseDetail.create_time)}`
            : undefined
        }
        size="xl"
        footer={
          <Button type="button" variant="outline" size="lg" onClick={() => setDetailOpen(false)}>
            关闭
          </Button>
        }
      >
        {detailLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : detailError ? (
          <ErrorState title="详情加载失败" description={detailError} />
        ) : reverseDetail ? (
          reverseDetail.status === "success" ? (
            <div className="space-y-4">
              {reverseDetail.media_type === "video" && reverseDetail.source_url ? (
                <InsightView key={reverseDetail.id} taskId={reverseDetail.id} />
              ) : null}
              <ResultView
                prompt={reverseDetail.prompt}
                negativePrompt={reverseDetail.negative_prompt}
                analysis={reverseDetail.analysis}
                promptLabel={reverseDetail.operation === "audio_extract" ? "音频转写" : undefined}
              />
            </div>
          ) : (
            <div className="rounded-[10px] border border-danger/30 bg-danger-soft/40 p-4 text-[12px] text-danger">
              {reverseDetail.error_message || `任务状态：${statusLabel(reverseDetail.status)}`}
            </div>
          )
        ) : null}
      </Modal>
    </section>
  );
}
