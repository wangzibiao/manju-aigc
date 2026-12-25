"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import {
  assetUrl,
  createGeneration,
  deleteGeneration,
  downloadGenerationAsset,
  errorMessage,
  formatTime,
  generationDetail,
  type GenerationRecord,
} from "@/lib/api";
import { vendorLabelForProvider } from "@/lib/provider-labels";
import { cn } from "@/lib/utils";
import { useAuth } from "./providers";
import { ShareWorkDialog } from "./ShareWorkDialog";
import { SubmitWorkDialog } from "./SubmitWorkDialog";

function statusKey(state: string): "success" | "failed" | "pending" {
  if (state === "succeeded" || state === "success") return "success";
  if (state === "failed" || state === "error" || state === "expired") return "failed";
  return "pending";
}

function statusTone(state: string): string {
  const key = statusKey(state);
  if (key === "success") return "bg-success-soft text-success";
  if (key === "failed") return "bg-danger-soft text-danger";
  return "bg-warning-soft text-warning";
}

function statusLabel(state: string): string {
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
  return map[state] || state || "未知";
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

export function GenerationDetail({ id }: { id: number }) {
  const router = useRouter();
  const { user, ready, openLogin, refreshUser } = useAuth();
  const { toast } = useToast();

  const [record, setRecord] = useState<GenerationRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState<number | null>(null);
  const [downloadingAll, setDownloadingAll] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [submitOpen, setSubmitOpen] = useState(false);
  const [version, setVersion] = useState(0);

  const valid = Number.isFinite(id) && id > 0;

  useEffect(() => {
    if (!valid || !ready || !user) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    void generationDetail(id)
      .then((data) => {
        if (!cancelled) setRecord(data);
      })
      .catch((fetchError) => {
        if (!cancelled) setError(errorMessage(fetchError));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, valid, ready, user, version]);

  const pending = record ? statusKey(record.state) === "pending" : false;

  useEffect(() => {
    if (!pending) return;
    const timer = window.setInterval(() => {
      void generationDetail(id)
        .then(setRecord)
        .catch(() => {});
    }, 4000);
    return () => window.clearInterval(timer);
  }, [pending, id]);

  async function download(index: number) {
    if (!record) return;
    setDownloading(index);
    try {
      await downloadGenerationAsset(record.id, index);
    } catch (downloadError) {
      toast({ tone: "error", title: "下载失败", description: errorMessage(downloadError) });
    } finally {
      setDownloading(null);
    }
  }

  async function downloadAll() {
    if (!record?.assets?.length) return;
    setDownloadingAll(true);
    try {
      for (let index = 0; index < record.assets.length; index += 1) {
        await downloadGenerationAsset(record.id, index);
      }
    } catch (downloadError) {
      toast({ tone: "error", title: "下载失败", description: errorMessage(downloadError) });
    } finally {
      setDownloadingAll(false);
    }
  }

  async function copyText(text: string, title: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast({ tone: "success", title });
    } catch {
      toast({ tone: "error", title: "复制失败", description: "浏览器未授权剪贴板，请手动选择复制。" });
    }
  }

  async function retry() {
    if (!record) return;
    setRetrying(true);
    try {
      const created = await createGeneration({
        type: record.type,
        prompt: record.prompt,
        aspectRatio: optionString(record.options, "aspect_ratio") || undefined,
        duration: optionNumber(record.options, "duration"),
        resolution: optionString(record.options, "resolution") || undefined,
        provider: record.provider || undefined,
        videoStyle: optionString(record.options, "video_style") || undefined,
        referenceUrl: record.reference_urls?.[0] || undefined,
      });
      void refreshUser();
      toast({ tone: "success", title: "已重新提交生成任务", description: "消耗点数以实际结算为准。" });
      router.push(`/console/records/generation/${created.id}`);
    } catch (retryError) {
      toast({ tone: "error", title: "重新提交失败", description: errorMessage(retryError) });
    } finally {
      setRetrying(false);
    }
  }

  async function remove() {
    if (!record) return;
    if (!window.confirm("确定删除这条生成记录吗？")) return;
    setRemoving(true);
    try {
      await deleteGeneration(record.id);
      toast({ tone: "success", title: "记录已删除" });
      router.push("/console/records/generation");
    } catch (removeError) {
      toast({ tone: "error", title: "删除失败", description: errorMessage(removeError) });
      setRemoving(false);
    }
  }

  const backLink = (
    <Link href="/console/records/generation" className="text-[12px] text-brand transition hover:text-brand-strong">
      ‹ 返回生成记录
    </Link>
  );

  if (!valid) {
    return (
      <section className="rounded-[14px] border border-hairline bg-surface p-5 sm:p-7">
        <ErrorState title="记录不存在" description="生成记录编号无效，请返回列表重新选择。" />
        <div className="mt-4">{backLink}</div>
      </section>
    );
  }

  return (
    <section className="rounded-[14px] border border-hairline bg-surface p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {backLink}
          <h1 className="mt-2 text-[20px] font-semibold text-ink-strong">生成详情</h1>
          <p className="mt-1 text-[13px] text-ink-muted">
            {record
              ? `${record.type === "video" ? "视频生成" : "图片生成"} · ${formatTime(record.create_time)}`
              : "查看生成参数、结果素材与任务状态"}
          </p>
        </div>
        {record ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn("rounded-full px-3 py-1 text-[11px]", statusTone(record.state))}>
              {statusLabel(record.state)}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="md"
              onClick={() => void copyText(window.location.href, "详情链接已复制")}
            >
              复制链接
            </Button>
            <Button
              type="button"
              variant="brand"
              size="md"
              disabled={!record.assets.length}
              onClick={() => setShareOpen(true)}
            >
              分享作品
            </Button>
            <Button
              type="button"
              variant="outline"
              size="md"
              disabled={!record.assets.length}
              onClick={() => setSubmitOpen(true)}
            >
              投稿案例
            </Button>
            <Button type="button" variant="outline" size="md" disabled={retrying || removing} onClick={() => void retry()}>
              {retrying ? "提交中…" : "重新生成"}
            </Button>
            <Button type="button" variant="ghost" size="md" disabled={removing} onClick={() => void remove()}>
              {removing ? "删除中…" : "删除"}
            </Button>
          </div>
        ) : null}
      </div>

      {!ready || loading ? (
        <div className="mt-6 space-y-3">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : !user ? (
        <Empty
          className="mt-6"
          title="登录后查看生成详情"
          description="生成记录保存在你的账号下，登录后可查看参数、预览素材并下载。"
          action={
            <Button type="button" variant="brand" size="md" onClick={() => openLogin()}>
              登录 / 注册
            </Button>
          }
        />
      ) : error ? (
        <ErrorState
          className="mt-6"
          title="详情加载失败"
          description={error}
          onRetry={() => setVersion((value) => value + 1)}
        />
      ) : record ? (
        <div className="mt-6 grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 space-y-4">
            {pending ? (
              <div className="rounded-[8px] border border-hairline bg-surface-muted px-3 py-2.5">
                <div className="flex items-center justify-between text-[12px] text-ink-muted">
                  <span>任务处理中，页面每 4 秒自动刷新</span>
                  <span>{record.progress ? `${record.progress}%` : "排队中"}</span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-sunken">
                  <div
                    className="h-full rounded-full bg-brand transition-all duration-500"
                    style={{ width: `${Math.max(4, Math.min(100, record.progress || 0))}%` }}
                  />
                </div>
              </div>
            ) : null}

            <div>
              <div className="flex items-center justify-between gap-3">
                <p className="text-[12px] font-medium text-ink-muted">生成描述</p>
                <button
                  type="button"
                  onClick={() => void copyText(record.prompt, "生成描述已复制")}
                  className="text-[12px] text-brand transition hover:text-brand-strong"
                >
                  复制
                </button>
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words text-[13px] leading-6 text-ink-strong">
                {record.prompt}
              </p>
            </div>

            {record.message ? (
              <p
                className={cn(
                  "rounded-[8px] border px-3 py-2 text-[12px]",
                  statusKey(record.state) === "failed"
                    ? "border-danger/30 bg-danger-soft/40 text-danger"
                    : "border-hairline bg-surface-muted text-ink-muted",
                )}
              >
                {record.message}
              </p>
            ) : null}

            {record.reference_urls?.length ? (
              <div>
                <p className="text-[12px] font-medium text-ink-muted">参考素材</p>
                <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
                  {record.reference_urls.map((url, index) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={`${url}-${index}`}
                      src={assetUrl(url)}
                      alt={`参考素材 ${index + 1}`}
                      className="h-20 w-20 shrink-0 rounded-[6px] border border-hairline object-cover"
                    />
                  ))}
                </div>
              </div>
            ) : null}

            <div>
              <div className="flex items-center justify-between gap-3">
                <p className="text-[12px] font-medium text-ink-muted">
                  生成结果{record.assets?.length ? ` · ${record.assets.length} 个` : ""}
                </p>
                {(record.assets?.length ?? 0) > 1 ? (
                  <button
                    type="button"
                    disabled={downloadingAll || downloading !== null}
                    onClick={() => void downloadAll()}
                    className="text-[12px] text-brand transition hover:text-brand-strong disabled:opacity-50"
                  >
                    {downloadingAll ? "下载中…" : "下载全部"}
                  </button>
                ) : null}
              </div>
              {record.assets?.length ? (
                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                  {record.assets.map((asset, index) => (
                    <div key={`${asset.url}-${index}`} className="overflow-hidden rounded-[10px] border border-hairline">
                      {record.type === "video" ? (
                        <video src={assetUrl(asset.url)} controls className="h-52 w-full bg-black object-contain" />
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={assetUrl(asset.url)}
                          alt={`生成结果 ${index + 1}`}
                          className="h-52 w-full object-cover"
                        />
                      )}
                      <div className="flex items-center justify-between border-t border-hairline px-3 py-2">
                        <a href={assetUrl(asset.url)} target="_blank" rel="noreferrer" className="text-[12px] text-brand">
                          打开素材
                        </a>
                        <button
                          type="button"
                          disabled={downloading === index || downloadingAll}
                          onClick={() => void download(index)}
                          className="text-[12px] text-ink-muted transition hover:text-brand disabled:opacity-50"
                        >
                          {downloading === index ? "下载中…" : "下载"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-2 rounded-[8px] border border-dashed border-hairline bg-surface-muted px-4 py-8 text-center text-[12px] text-ink-dim">
                  {pending ? "任务处理中，完成后素材会自动刷新到这里。" : "暂无生成结果。"}
                </p>
              )}
            </div>
          </div>

          <aside className="space-y-3">
            <div className="rounded-[10px] border border-hairline p-4">
              <p className="text-[12px] font-semibold text-ink-strong">任务信息</p>
              <dl className="mt-3 space-y-2 text-[12px]">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-muted">状态</dt>
                  <dd className="text-right text-ink-strong">
                    {statusLabel(record.state)}
                    {record.progress ? ` · ${record.progress}%` : ""}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-muted">类型</dt>
                  <dd className="text-right text-ink-strong">{record.type === "video" ? "视频生成" : "图片生成"}</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-muted">上游渠道</dt>
                  <dd className="text-right text-ink-strong">
                    {[record.api_vendor || vendorLabelForProvider(record.provider || ""), record.api_config_name]
                      .filter(Boolean)
                      .join(" · ") || "默认"}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-muted">模型</dt>
                  <dd className="text-right text-ink-strong">{record.model || record.protocol || "默认"}</dd>
                </div>
                {optionString(record.options, "aspect_ratio") ? (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-ink-muted">画面比例</dt>
                    <dd className="text-right text-ink-strong">{optionString(record.options, "aspect_ratio")}</dd>
                  </div>
                ) : null}
                {optionString(record.options, "resolution") ? (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-ink-muted">清晰度</dt>
                    <dd className="text-right text-ink-strong">{optionString(record.options, "resolution")}</dd>
                  </div>
                ) : null}
                {optionNumber(record.options, "duration") ? (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-ink-muted">时长</dt>
                    <dd className="text-right text-ink-strong">{optionNumber(record.options, "duration")} 秒</dd>
                  </div>
                ) : null}
                {typeof record.cost === "number" ? (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-ink-muted">消耗</dt>
                    <dd className="text-right text-ink-strong">{record.cost} 点</dd>
                  </div>
                ) : null}
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-muted">创建时间</dt>
                  <dd className="text-right text-ink-strong">{formatTime(record.create_time)}</dd>
                </div>
                {record.update_time && record.update_time !== record.create_time ? (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-ink-muted">更新时间</dt>
                    <dd className="text-right text-ink-strong">{formatTime(record.update_time)}</dd>
                  </div>
                ) : null}
                {record.provider_task_id ? (
                  <div className="flex items-start justify-between gap-3">
                    <dt className="shrink-0 text-ink-muted">任务 ID</dt>
                    <dd className="min-w-0 break-all text-right text-ink-strong">{record.provider_task_id}</dd>
                  </div>
                ) : null}
              </dl>
            </div>

            <div className="rounded-[10px] border border-hairline p-4">
              <p className="text-[12px] text-ink-muted">需要新的结果？</p>
              <Link
                href={record.type === "video" ? "/console/tools/generate_video" : "/console/tools/generate_image"}
                className="mt-2 inline-flex h-9 items-center justify-center rounded-[8px] bg-brand-soft px-3 text-[12px] font-medium text-brand-strong"
              >
                去创作同类型内容
              </Link>
            </div>
          </aside>
        </div>
      ) : null}

      {record ? (
        <>
          <ShareWorkDialog open={shareOpen} record={record} onClose={() => setShareOpen(false)} />
          <SubmitWorkDialog open={submitOpen} record={record} onClose={() => setSubmitOpen(false)} />
        </>
      ) : null}
    </section>
  );
}
