"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import {
  errorMessage,
  viralCloneAssembly,
  viralCloneAssemblyAction,
} from "@/lib/api";
import {
  ASSEMBLY_HEIGHT,
  ASSEMBLY_MAX_SECONDS,
  ASSEMBLY_MIN_SECONDS,
  ASSEMBLY_SHOT_SECONDS,
  ASSEMBLY_WIDTH,
  assemblyStatusLabel,
  type ViralCloneAssemblyView,
} from "@/lib/viral-clone-assembly";
import { audioStatusLabel } from "@/lib/viral-clone-audio";
import { shotVideoStatusLabel } from "@/lib/viral-clone-shot-videos";
import { cn } from "@/lib/utils";

const STATUS_TONE: Record<string, string> = {
  idle: "bg-surface-muted text-ink-dim",
  running: "bg-amber-50 text-amber-700",
  succeeded: "bg-emerald-50 text-emerald-700",
  failed: "bg-danger-soft text-danger",
};

function clock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return `${minutes}:${rest.toFixed(1).padStart(4, "0")}`;
}

function formatBytes(bytes: number): string {
  if (!bytes) return "—";
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function downloadSrt(view: ViralCloneAssemblyView) {
  if (!view.subtitle_srt) return;
  const blob = new Blob([view.subtitle_srt], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `viral-clone-${view.task_id}-subtitles.srt`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function ViralCloneAssembly({ taskId }: { taskId: number }) {
  const { toast } = useToast();
  const [view, setView] = useState<ViralCloneAssemblyView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    viralCloneAssembly(taskId)
      .then((data) => {
        if (!cancelled) setView(data);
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
  }, [taskId]);

  async function assemble() {
    if (!view) return;
    if (
      !window.confirm(
        `将把 ${view.shots.length} 个镜头的视频与配音合成为 ${ASSEMBLY_WIDTH}×${ASSEMBLY_HEIGHT}、${ASSEMBLY_SHOT_SECONDS} 秒/镜的成片，并烧录字幕${
          view.bgm_title ? "、混入 BGM" : ""
        }。是否继续？`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      const data = await viralCloneAssemblyAction(taskId);
      setView(data.view);
      toast({
        tone: "success",
        title: view.stale ? "成片已重新合成" : "成片合成完成",
        description: `${data.duration_sec.toFixed(1)} 秒 · ${formatBytes(data.size_bytes)}，可预览与下载。`,
      });
    } catch (cause) {
      toast({ tone: "error", title: "合成失败", description: errorMessage(cause) });
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <section className="rounded-[14px] border border-hairline bg-surface p-5 sm:p-7">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="mt-4 h-64 w-full" />
      </section>
    );
  }

  if (!view) {
    return (
      <section className="rounded-[14px] border border-hairline bg-surface p-5 sm:p-7">
        <Link
          href={`/console/records/viral-clone/${taskId}`}
          className="text-[12px] text-brand hover:text-brand-strong"
        >
          ‹ 返回改写方案
        </Link>
        <h1 className="mt-2 text-[20px] font-semibold text-ink-strong">成片组装</h1>
        <p className="mt-3 rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
          {error || "还不能合成成片。请先保存改写方案、生成逐镜视频并完成配音。"}
        </p>
      </section>
    );
  }

  const blocked = view.blockers.length > 0;
  const buttonLabel = busy
    ? "合成中…"
    : view.stale
      ? "重新合成成片"
      : view.video_url
        ? "重新合成成片"
        : "合成成片";

  return (
    <section className="rounded-[14px] border border-hairline bg-surface p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3 text-[12px]">
            <Link
              href={`/console/records/viral-clone/${taskId}`}
              className="text-brand hover:text-brand-strong"
            >
              ‹ 返回改写方案
            </Link>
            <Link
              href={`/console/records/viral-clone/${taskId}/keyframes`}
              className="text-brand hover:text-brand-strong"
            >
              关键帧
            </Link>
            <Link
              href={`/console/records/viral-clone/${taskId}/videos`}
              className="text-brand hover:text-brand-strong"
            >
              逐镜视频
            </Link>
            <Link
              href={`/console/records/viral-clone/${taskId}/audio`}
              className="text-brand hover:text-brand-strong"
            >
              配音与字幕
            </Link>
          </div>
          <h1 className="mt-2 text-[20px] font-semibold text-ink-strong">成片组装</h1>
          <p className="mt-1 text-[13px] text-ink-muted">
            按 {ASSEMBLY_SHOT_SECONDS} 秒镜头顺序拼接，统一 {ASSEMBLY_WIDTH}×{ASSEMBLY_HEIGHT} 竖屏、烧录逐句字幕并混入 BGM，输出可下载的 MP4 成片。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-surface-muted px-3 py-1 text-[11px] text-ink-muted">
            Run #{view.assembly_run_id ?? "未创建"}
          </span>
          <span className={cn("rounded-full px-3 py-1 text-[11px]", STATUS_TONE[view.status])}>
            {assemblyStatusLabel(view.status)}
          </span>
          <span className="rounded-full bg-brand-soft px-3 py-1 text-[11px] text-brand-strong">
            {view.ready_count}/{view.shots.length} 镜就绪
          </span>
          <span className="rounded-full bg-surface-muted px-3 py-1 text-[11px] text-ink-muted">
            {view.total_seconds} 秒 · {view.shots.length} 镜
          </span>
          {view.stale ? (
            <span className="rounded-full bg-amber-50 px-3 py-1 text-[11px] text-amber-700">
              素材已更新
            </span>
          ) : null}
        </div>
      </div>

      <ol className="mt-4 flex flex-wrap items-center gap-1.5 text-[11px]">
        {["理解", "方案", "分镜", "关键帧", "成片", "确认"].map((stage, index) => (
          <li
            key={stage}
            className={cn(
              "rounded-full px-2.5 py-1",
              index === 4
                ? "bg-brand-soft font-medium text-brand-strong"
                : index < 4
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-surface-muted text-ink-dim",
            )}
          >
            {index < 4 ? "✓ " : ""}
            {stage}
          </li>
        ))}
      </ol>

      {blocked ? (
        <div className="mt-3 rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
          <p className="font-medium">暂时不能合成</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {view.blockers.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {error || view.error ? (
        <p className="mt-3 rounded-[10px] border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] text-danger">
          {error || view.error}
        </p>
      ) : null}

      <div className="mt-4 grid gap-3 lg:grid-cols-[300px_minmax(0,1fr)]">
        <div className="rounded-[12px] border border-hairline bg-black/90 p-2">
          {view.video_url ? (
            <video
              key={view.video_url}
              src={view.video_url}
              poster={view.cover_url || undefined}
              controls
              playsInline
              preload="metadata"
              className="mx-auto aspect-[9/16] max-h-[520px] w-full rounded-[8px] object-contain"
            />
          ) : (
            <div className="flex aspect-[9/16] max-h-[520px] w-full items-center justify-center rounded-[8px] border border-dashed border-white/20 px-4 text-center text-[11px] text-white/60">
              还没有成片。逐镜视频与配音全部就绪后，点击「合成成片」。
            </div>
          )}
        </div>

        <div className="grid content-start gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="brand"
              size="md"
              disabled={busy || blocked}
              onClick={() => void assemble()}
            >
              {buttonLabel}
            </Button>
            <a
              href={view.video_url || undefined}
              download={view.video_url ? `viral-clone-${taskId}.mp4` : undefined}
              className={cn(
                "inline-flex h-9 items-center rounded-[8px] border border-hairline px-3 text-[13px]",
                view.video_url
                  ? "text-ink-strong hover:border-brand hover:text-brand"
                  : "pointer-events-none text-ink-dim opacity-60",
              )}
              aria-disabled={!view.video_url}
            >
              下载 MP4
            </a>
            <a
              href={view.cover_url || undefined}
              download={view.cover_url ? `viral-clone-${taskId}-cover.jpg` : undefined}
              className={cn(
                "inline-flex h-9 items-center rounded-[8px] border border-hairline px-3 text-[13px]",
                view.cover_url
                  ? "text-ink-strong hover:border-brand hover:text-brand"
                  : "pointer-events-none text-ink-dim opacity-60",
              )}
              aria-disabled={!view.cover_url}
            >
              下载封面
            </a>
            <Button
              type="button"
              variant="outline"
              size="md"
              disabled={!view.subtitle_srt || busy}
              onClick={() => downloadSrt(view)}
            >
              下载 SRT
            </Button>
          </div>

          <div className="grid gap-2 rounded-[12px] border border-hairline bg-surface-muted/30 p-3 sm:grid-cols-2">
            <div>
              <p className="text-[11px] text-ink-dim">成片规格</p>
              <p className="mt-0.5 text-[12px] text-ink-strong">
                {view.width && view.height
                  ? `${view.width}×${view.height}`
                  : `${ASSEMBLY_WIDTH}×${ASSEMBLY_HEIGHT}`}{" "}
                · {view.fps || 30} fps
              </p>
              <p className="mt-0.5 text-[11px] text-ink-muted">
                H.264 / AAC · MP4 faststart · 字幕已烧录
              </p>
            </div>
            <div>
              <p className="text-[11px] text-ink-dim">时长与体积</p>
              <p className="mt-0.5 text-[12px] text-ink-strong">
                {view.duration_sec ? `${view.duration_sec.toFixed(2)} 秒` : "—"} ·{" "}
                {formatBytes(view.size_bytes)}
              </p>
              <p className="mt-0.5 text-[11px] text-ink-muted">
                渠道要求 {ASSEMBLY_MIN_SECONDS}–{ASSEMBLY_MAX_SECONDS} 秒、9:16 竖屏
              </p>
            </div>
            <div className="sm:col-span-2">
              <p className="text-[11px] text-ink-dim">配音与 BGM</p>
              <p className="mt-0.5 text-[12px] text-ink-strong">
                {view.shots.reduce((sum, shot) => sum + shot.cues.length, 0)} 句字幕
                {view.bgm_title
                  ? ` · BGM《${view.bgm_title}》${view.bgm_volume}%`
                  : " · 未选择 BGM"}
              </p>
              {view.cover_url ? (
                <img
                  src={view.cover_url}
                  alt="成片封面"
                  className="mt-2 h-24 w-14 rounded-[6px] border border-hairline object-cover"
                />
              ) : null}
            </div>
          </div>

          {view.notes.length ? (
            <ul className="rounded-[10px] border border-hairline bg-surface-muted/40 px-3 py-2 text-[11px] text-ink-muted">
              {view.notes.map((note) => (
                <li key={note}>· {note}</li>
              ))}
            </ul>
          ) : null}

          <p className="text-[11px] text-ink-dim">
            镜头素材改动（重新生成视频或修改配音脚本）后成片会标记「素材已更新」，需要重新合成。
            {view.assembled_at
              ? ` 最近合成：${new Date(view.assembled_at).toLocaleString("zh-CN")}`
              : ""}
          </p>
        </div>
      </div>

      <div className="mt-4 grid gap-2">
        {view.shots.map((shot) => (
          <div
            key={shot.index}
            className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-hairline bg-surface px-3 py-2"
          >
            <div className="min-w-0">
              <p className="text-[12px] font-semibold text-ink-strong">
                镜头 {shot.index}
                <span className="ml-2 font-normal text-ink-muted">
                  {clock(shot.start)} – {clock(shot.end)} · {shot.shot_size || "景别待补"}
                </span>
              </p>
              <p className="mt-0.5 text-[11px] text-ink-muted">
                {shot.cues.length} 句字幕
                {shot.overflow ? " · 配音超出镜头时长，已按镜头截断" : ""}
                {shot.blocker ? ` · ${shot.blocker}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
              <span
                className={cn(
                  "rounded-full px-2 py-0.5",
                  shot.video_status === "succeeded" && !shot.video_stale
                    ? "bg-emerald-50 text-emerald-700"
                    : "bg-surface-muted text-ink-dim",
                )}
              >
                视频 · {shotVideoStatusLabel(shot.video_status)}
                {shot.video_stale ? "（已过期）" : ""}
              </span>
              <span
                className={cn(
                  "rounded-full px-2 py-0.5",
                  shot.audio_status === "succeeded" && !shot.audio_stale
                    ? "bg-emerald-50 text-emerald-700"
                    : "bg-surface-muted text-ink-dim",
                )}
              >
                配音 · {audioStatusLabel(shot.audio_status)}
                {shot.audio_stale ? "（脚本已改）" : ""}
              </span>
              <span
                className={cn(
                  "rounded-full px-2 py-0.5",
                  shot.ready ? "bg-brand-soft text-brand-strong" : "bg-amber-50 text-amber-700",
                )}
              >
                {shot.ready ? "就绪" : "待补齐"}
              </span>
            </div>
          </div>
        ))}
      </div>

      {!view.shots.length ? (
        <p className="mt-3 rounded-[10px] border border-dashed border-hairline px-3 py-6 text-center text-[12px] text-ink-dim">
          当前改写方案没有可用分镜。
        </p>
      ) : null}
    </section>
  );
}
