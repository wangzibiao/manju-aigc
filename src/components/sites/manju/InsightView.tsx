"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import {
  ApiError,
  assetUrl,
  createReverseInsight,
  errorMessage,
  reverseInsight,
  type InsightRecord,
  type InsightShotTimeline,
  type InsightShotView,
  type ReverseInsightView,
} from "@/lib/api";
import { cn } from "@/lib/utils";

type InsightViewProps = {
  taskId: number;
};

type Coverage = {
  shots: number;
  ok: number;
  degraded: number;
  failed: number;
};

function clock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return `${minutes}:${rest.toFixed(3).padStart(6, "0")}`;
}

function coverageOf(insight: InsightRecord): Coverage | null {
  const value = insight.evidence.coverage;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const number = (key: string) => {
    const parsed = Number(record[key]);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return {
    shots: number("shots"),
    ok: number("ok"),
    degraded: number("degraded"),
    failed: number("failed"),
  };
}

function notesOf(insight: InsightRecord): string[] {
  const value = insight.evidence.notes;
  return Array.isArray(value)
    ? value.filter((note): note is string => typeof note === "string" && note.trim() !== "")
    : [];
}

function metadataOnlyOf(insight: InsightRecord): boolean {
  return insight.evidence.metadata_only === true;
}

function shotStatusTone(status: string | null): string {
  if (status === "ok") return "bg-emerald-50 text-emerald-700";
  if (status === "degraded") return "bg-amber-50 text-amber-700";
  if (status === "failed") return "bg-danger-soft text-danger";
  return "bg-surface-muted text-ink-dim";
}

function shotStatusLabel(status: string | null): string {
  if (status === "ok") return "理解正常";
  if (status === "degraded") return "降级";
  if (status === "failed") return "失败";
  return "未记录";
}

function shotText(shot: InsightShotView): string {
  const lines = [
    `镜头 ${shot.index}｜${clock(shot.start)} - ${clock(shot.end)}（${shot.duration_sec.toFixed(3)}s）`,
    shot.shot_size ? `景别：${shot.shot_size}` : "",
    shot.visual ? `画面：${shot.visual}` : "",
    shot.narration ? `口播：${shot.narration}` : "",
    shot.text_overlay ? `画面文字：${shot.text_overlay}` : "",
    shot.role ? `角色：${shot.role}` : "",
    shot.emotion ? `情绪：${shot.emotion}` : "",
    `原片片段：${shot.clip.fragment_url}`,
  ];
  return lines.filter(Boolean).join("\n");
}

async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    try {
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      textarea.remove();
    }
  }
}

function TagList({
  title,
  items,
  empty,
  tone = "neutral",
}: {
  title: string;
  items: string[];
  empty: string;
  tone?: "neutral" | "danger";
}) {
  return (
    <div>
      <p className="text-[11px] font-medium uppercase tracking-wide text-ink-dim">{title}</p>
      {items.length ? (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {items.map((item, index) => (
            <span
              key={`${item}-${index}`}
              className={cn(
                "rounded-full px-2.5 py-1 text-[11px]",
                tone === "danger"
                  ? "bg-danger-soft/60 text-danger"
                  : "bg-surface-muted text-ink-muted",
              )}
            >
              {item}
            </span>
          ))}
        </div>
      ) : (
        <p className="mt-1 text-[11px] leading-5 text-ink-dim">{empty}</p>
      )}
    </div>
  );
}

export function InsightView({ taskId }: InsightViewProps) {
  const { toast } = useToast();
  const videoRef = useRef<HTMLVideoElement>(null);
  const pendingSeekRef = useRef<{ start: number; end: number; index: number } | null>(null);

  const [data, setData] = useState<ReverseInsightView | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [videoError, setVideoError] = useState("");
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [stopAt, setStopAt] = useState<number | null>(null);
  const [copied, setCopied] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setData(null);
    setActiveIndex(null);
    setCopied(null);
    reverseInsight(taskId)
      .then((view) => {
        if (active) setData(view);
      })
      .catch((cause) => {
        if (!active) return;
        if (cause instanceof ApiError && cause.code === 404) {
          setData(null);
          return;
        }
        setError(errorMessage(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [taskId]);

  function applyPendingSeek() {
    const video = videoRef.current;
    const pending = pendingSeekRef.current;
    if (!video || !pending) return;
    pendingSeekRef.current = null;
    try {
      video.currentTime = pending.start;
      void video.play().catch(() => undefined);
      setStopAt(pending.end);
    } catch {
      setStopAt(null);
    }
  }

  function seek(shot: InsightShotView) {
    setActiveIndex(shot.index);
    setVideoError("");
    pendingSeekRef.current = {
      start: shot.clip.start,
      end: shot.clip.end,
      index: shot.index,
    };
    const video = videoRef.current;
    if (!video) return;
    if (video.readyState >= 1) {
      applyPendingSeek();
    } else {
      video.load();
    }
  }

  function onTimeUpdate() {
    const video = videoRef.current;
    if (!video || stopAt === null) return;
    if (video.currentTime >= stopAt - 0.02) {
      video.pause();
      try {
        video.currentTime = stopAt;
      } catch {
        // 某些浏览器在元数据未就绪时会拒绝跳转，保持当前帧即可。
      }
      setStopAt(null);
    }
  }

  async function copyShot(shot: InsightShotView) {
    const ok = await writeClipboard(shotText(shot));
    if (!ok) {
      toast({ tone: "error", title: "复制失败", description: "浏览器未授权剪贴板访问。" });
      return;
    }
    setCopied(shot.index);
    window.setTimeout(() => setCopied((value) => (value === shot.index ? null : value)), 1500);
  }

  async function create() {
    setCreating(true);
    setError("");
    try {
      const view = await createReverseInsight(taskId);
      setData(view);
      setActiveIndex(view.shots.shots[0]?.index ?? null);
      toast({
        tone: "success",
        title: "分镜理解已生成",
        description: "点击右侧任一分镜即可定位原片区间。",
      });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setCreating(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-44 w-full" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-[10px] border border-hairline bg-surface-muted/40 p-4">
        <p className="text-[13px] font-semibold text-ink-strong">分镜理解</p>
        <p className="mt-1 text-[12px] leading-6 text-ink-muted">
          当前解析记录只有提示词与文字分析。可对原视频补做抽帧、口播转写与逐镜视觉/OCR，生成可点击定位的分镜表。
        </p>
        {error ? <p className="mt-2 text-[12px] text-danger">{error}</p> : null}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="button" variant="brand" size="md" onClick={() => void create()} disabled={creating}>
            {creating ? "生成中，请稍候…" : "生成分镜理解"}
          </Button>
          <span className="text-[11px] text-ink-dim">
            将调用已启用的转写/视觉能力，耗时与点数按实际用量结算。
          </span>
        </div>
      </div>
    );
  }

  const insight = data.insight;
  const timeline: InsightShotTimeline = data.shots;
  const coverage = coverageOf(insight);
  const notes = notesOf(insight);
  const metadataOnly = metadataOnlyOf(insight);
  const videoUrl = assetUrl(insight.payload.source.url || timeline.source.url);
  const style = insight.payload.style;
  const transfer = insight.payload.product_transfer;
  const styleText = [style.palette, style.pace, style.music].filter(Boolean).join(" · ");

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-[13px] font-semibold text-ink-strong">分镜理解</h4>
        <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-[10px] text-brand-strong">
          {insight.status === "ready" ? "就绪" : "草稿"}
        </span>
        {metadataOnly ? (
          <span className="rounded-full bg-danger-soft px-2.5 py-0.5 text-[10px] text-danger">
            仅元数据
          </span>
        ) : null}
        <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-[10px] text-ink-muted">
          置信度 {Math.round(insight.confidence * 100)}%
        </span>
        {coverage ? (
          <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-[10px] text-ink-muted">
            镜头覆盖 {coverage.ok + coverage.degraded}/{coverage.shots}
          </span>
        ) : null}
        <span
          className={cn(
            "rounded-full px-2.5 py-0.5 text-[10px]",
            timeline.within_tolerance ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700",
          )}
        >
          对齐误差 ≤ {timeline.tolerance_sec}s
        </span>
        {timeline.shots.length ? (
          <Link
            href={`/console/records/viral-clone/${taskId}`}
            className="ml-auto rounded-full bg-brand px-3 py-1 text-[11px] font-medium text-white transition hover:bg-brand-strong"
          >
            编辑改写方案 →
          </Link>
        ) : null}
      </div>

      {metadataOnly ? (
        <div className="rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-5 text-amber-800">
          本次理解未获得可对齐到分镜的口播或画面内容，仅保留原片与分镜元数据；结构、风格、风险与逐镜内容均未生成，可稍后重新生成。
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
        <div className="space-y-3">
          <div className="overflow-hidden rounded-[10px] border border-hairline bg-black">
            {videoUrl ? (
              <video
                ref={videoRef}
                src={videoUrl}
                controls
                playsInline
                preload="metadata"
                className="aspect-video w-full bg-black"
                onLoadedMetadata={applyPendingSeek}
                onTimeUpdate={onTimeUpdate}
                onError={() =>
                  setVideoError("原片无法直接播放，可复制分镜片段链接在播放器中打开。")
                }
              />
            ) : (
              <div className="grid aspect-video place-items-center text-[12px] text-white/60">
                缺少原片地址
              </div>
            )}
          </div>
          <p className="text-[11px] leading-5 text-ink-dim">
            点击右侧任一分镜即可定位原片时间段；分镜边界保留毫秒精度，最大舍入误差{" "}
            {timeline.max_rounding_error_sec}s。
          </p>
          {videoError ? <p className="text-[11px] text-amber-700">{videoError}</p> : null}

          <div className="space-y-3 rounded-[10px] border border-hairline p-4">
            <TagList
              title="结构"
              items={insight.payload.structure}
              empty="当前理解尚未提炼结构，可先按分镜逐条查看。"
            />
            <TagList
              title="风险"
              items={insight.payload.risks}
              empty="暂无风险标注。"
              tone="danger"
            />
            {styleText ? (
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wide text-ink-dim">风格</p>
                <p className="mt-1 text-[12px] leading-6 text-ink-muted">{styleText}</p>
              </div>
            ) : null}
            {transfer.keep.length || transfer.replace.length ? (
              <div className="grid gap-2 sm:grid-cols-2">
                <TagList title="保留" items={transfer.keep} empty="未标注" />
                <TagList title="替换" items={transfer.replace} empty="未标注" />
              </div>
            ) : null}
            {notes.length ? (
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wide text-ink-dim">降级说明</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] leading-5 text-ink-muted">
                  {notes.map((note, index) => (
                    <li key={`${note}-${index}`}>{note}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {timeline.issues.length ? (
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wide text-ink-dim">时间轴检查</p>
                <ul className="mt-1 space-y-0.5 text-[11px] leading-5 text-amber-700">
                  {timeline.issues.map((issue, index) => (
                    <li key={`${issue.code}-${index}`}>{issue.message}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[12px] font-medium text-ink-strong">分镜表 · {timeline.shots.length} 镜</p>
            <p className="text-[11px] text-ink-dim">口播按时间区间归入分镜</p>
          </div>
          {timeline.shots.length ? (
            timeline.shots.map((shot) => {
              const active = activeIndex === shot.index;
              return (
                <article
                  key={shot.index}
                  className={cn(
                    "rounded-[10px] border p-3 transition",
                    active
                      ? "border-brand/50 bg-brand-soft/20"
                      : "border-hairline hover:border-brand/30",
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => seek(shot)}
                      aria-pressed={active}
                      className="flex min-w-0 flex-1 items-start gap-3 text-left"
                    >
                      {shot.keyframe_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={assetUrl(shot.keyframe_url)}
                          alt={`镜头 ${shot.index} 关键帧`}
                          className="h-16 w-16 shrink-0 rounded-[6px] bg-surface-muted object-cover"
                        />
                      ) : (
                        <span className="grid h-16 w-16 shrink-0 place-items-center rounded-[6px] bg-surface-muted text-[10px] text-ink-dim">
                          无关键帧
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[12px] font-semibold text-ink-strong">
                            镜头 {String(shot.index).padStart(2, "0")}
                          </span>
                          <span className="text-[11px] text-ink-muted">
                            {clock(shot.start)} - {clock(shot.end)}
                          </span>
                          <span className="text-[10px] text-ink-dim">{shot.duration_sec.toFixed(3)}s</span>
                          <span
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[10px]",
                              shotStatusTone(shot.status),
                            )}
                          >
                            {shotStatusLabel(shot.status)}
                          </span>
                        </span>
                        {shot.visual ? (
                          <span className="mt-1 block text-[12px] leading-5 text-ink-muted">
                            {shot.visual}
                          </span>
                        ) : null}
                        {shot.narration ? (
                          <span className="mt-1 block text-[11px] leading-5 text-ink-muted">
                            <span className="text-ink-dim">口播：</span>
                            {shot.narration}
                          </span>
                        ) : null}
                        {shot.text_overlay ? (
                          <span className="mt-1 block text-[11px] leading-5 text-ink-muted">
                            <span className="text-ink-dim">画面文字：</span>
                            {shot.text_overlay}
                          </span>
                        ) : null}
                        <span className="mt-1 flex flex-wrap gap-1.5">
                          {shot.shot_size ? (
                            <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[10px] text-ink-muted">
                              {shot.shot_size}
                            </span>
                          ) : null}
                          {shot.role ? (
                            <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[10px] text-ink-muted">
                              {shot.role}
                            </span>
                          ) : null}
                          {shot.emotion ? (
                            <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[10px] text-ink-muted">
                              {shot.emotion}
                            </span>
                          ) : null}
                        </span>
                        {shot.errors.length ? (
                          <span className="mt-1 block text-[10px] text-amber-700">
                            {shot.errors.join("；")}
                          </span>
                        ) : null}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void copyShot(shot)}
                      className="shrink-0 rounded-[6px] border border-hairline bg-surface px-2.5 py-1 text-[11px] text-ink-muted transition hover:border-brand/40 hover:text-brand"
                    >
                      {copied === shot.index ? "已复制" : "复制"}
                    </button>
                  </div>
                  <p className="mt-2 truncate font-mono text-[10px] text-ink-dim">{shot.clip.fragment_url}</p>
                </article>
              );
            })
          ) : (
            <div className="rounded-[10px] border border-hairline p-4 text-[12px] text-ink-muted">
              本次理解没有产出分镜，请查看降级说明后重试。
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
