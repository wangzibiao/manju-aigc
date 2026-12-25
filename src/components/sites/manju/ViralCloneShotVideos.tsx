"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import {
  errorMessage,
  generationProviders,
  viralCloneShotVideoAction,
  viralCloneShotVideos,
} from "@/lib/api";
import type { GenerationProvider } from "@/lib/api";
import {
  shotVideoStatusLabel,
  type ShotVideoShot,
  type ViralCloneShotVideoView,
} from "@/lib/viral-clone-shot-videos";
import { cn } from "@/lib/utils";

const STATUS_TONE: Record<string, string> = {
  pending: "bg-surface-muted text-ink-dim",
  generating: "bg-warning-soft text-warning",
  succeeded: "bg-emerald-50 text-emerald-700",
  failed: "bg-danger-soft text-danger",
};

function clock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return `${minutes}:${rest.toFixed(1).padStart(4, "0")}`;
}

function buttonLabel(shot: ShotVideoShot): string {
  if (shot.status === "generating") return "生成中…";
  if (shot.status === "succeeded") return "重做该镜";
  if (shot.status === "failed") return "重试该镜";
  return "生成该镜";
}

function ShotVideoCard({
  shot,
  points,
  duration,
  providerReady,
  busy,
  onGenerate,
}: {
  shot: ShotVideoShot;
  points: number;
  duration: number;
  providerReady: boolean;
  busy: boolean;
  onGenerate: () => void;
}) {
  return (
    <div className="rounded-[12px] border border-hairline bg-surface p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[12px] font-semibold text-ink-strong">
            镜头 {shot.index}
            <span className="ml-2 font-normal text-ink-muted">
              {clock(shot.start)} – {clock(shot.end)} · {shot.shot_size || "景别待补"}
            </span>
          </p>
          <p className="mt-1 line-clamp-2 text-[11px] leading-5 text-ink-dim">
            画面：{shot.visual || "无画面描述"}
          </p>
          <p className="mt-0.5 line-clamp-2 text-[11px] leading-5 text-ink-dim">
            脚本：{shot.script || "尚未改写，将按原画面生成"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {shot.stale ? (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] text-amber-700">
              关键帧已换
            </span>
          ) : null}
          <span className={cn("rounded-full px-2 py-0.5 text-[10px]", STATUS_TONE[shot.status])}>
            {shotVideoStatusLabel(shot.status)}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || !providerReady || !shot.keyframe_ready || shot.status === "generating"}
            onClick={onGenerate}
          >
            {buttonLabel(shot)}
          </Button>
        </div>
      </div>

      {shot.error ? (
        <p className="mt-2 rounded-[8px] bg-danger-soft px-2 py-1.5 text-[11px] text-danger">
          {shot.error}
        </p>
      ) : null}

      <div className="mt-2 grid grid-cols-[64px_minmax(0,1fr)] gap-2">
        <div className="overflow-hidden rounded-[8px] border border-hairline bg-surface-muted">
          {shot.keyframe_ready ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={shot.keyframe_url}
              alt={`镜头 ${shot.index} 关键帧`}
              className="aspect-[9/16] w-full object-cover"
            />
          ) : (
            <span className="grid aspect-[9/16] w-full place-items-center px-1 text-center text-[10px] text-ink-dim">
              未选用关键帧
            </span>
          )}
        </div>
        <div className="min-w-0">
          {shot.video_url ? (
            <video
              src={shot.video_url}
              controls
              playsInline
              preload="metadata"
              className="aspect-[9/16] w-full rounded-[8px] border border-hairline bg-black object-cover"
            />
          ) : (
            <div className="grid aspect-[9/16] w-full place-items-center rounded-[8px] border border-dashed border-hairline px-3 text-center text-[11px] text-ink-dim">
              {shot.status === "generating"
                ? `正在生成 ${duration} 秒视频…`
                : `还没有视频。生成后为 ${duration} 秒竖屏片段，预计 ${points} 点。`}
            </div>
          )}
          {shot.video_url && shot.status === "generating" ? (
            <p className="mt-1 text-[10px] text-warning">重新生成中，完成前仍展示上一版视频。</p>
          ) : null}
          {shot.task_id ? (
            <p className="mt-1 truncate text-[10px] text-ink-dim">任务 #{shot.task_id}</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function ViralCloneShotVideos({ taskId }: { taskId: number }) {
  const { toast } = useToast();
  const [view, setView] = useState<ViralCloneShotVideoView | null>(null);
  const [providers, setProviders] = useState<GenerationProvider[]>([]);
  const [provider, setProvider] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    viralCloneShotVideos(taskId)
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

  useEffect(() => {
    let active = true;
    generationProviders("video")
      .then((list) => {
        if (!active) return;
        setProviders(list);
        setProvider((current) => current || list[0]?.provider || "");
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const generating = (view?.generating_count ?? 0) > 0;

  useEffect(() => {
    if (!generating || busy) return;
    const timer = window.setInterval(() => {
      viralCloneShotVideoAction(taskId, { action: "refresh" })
        .then((data) => setView(data.view))
        .catch(() => undefined);
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [generating, busy, taskId]);

  const missing = useMemo(
    () =>
      (view?.shots ?? []).filter(
        (shot) => !shot.task_id && shot.status !== "generating" && shot.keyframe_ready,
      ),
    [view],
  );
  const keyframeReadyCount = useMemo(
    () => (view?.shots ?? []).filter((shot) => shot.keyframe_ready).length,
    [view],
  );

  function confirmGenerate(label: string, count: number): boolean {
    if (!view) return false;
    return window.confirm(
      `${label}\n将提交 ${count} 个 5 秒视频任务，预计消耗 ${count * view.points_per_video} 点。是否继续？`,
    );
  }

  async function generateMissing() {
    if (!view || !missing.length || !provider) return;
    if (!confirmGenerate(`为 ${missing.length} 个镜头生成视频？`, missing.length)) return;
    setBusy("missing");
    try {
      const data = await viralCloneShotVideoAction(taskId, {
        action: "generate",
        missing: true,
        provider,
      });
      setView(data.view);
      toast({
        tone: "info",
        title: "已提交逐镜视频",
        description: `${data.submitted_tasks} 个任务，预计消耗 ${data.points} 点；完成后自动刷新。`,
      });
    } catch (cause) {
      toast({ tone: "error", title: "提交失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  async function generateShot(shot: ShotVideoShot) {
    if (!view || !provider) return;
    const label =
      shot.status === "succeeded"
        ? `重做镜头 ${shot.index} 的视频？`
        : shot.status === "failed"
          ? `重试镜头 ${shot.index} 的视频？`
          : `生成镜头 ${shot.index} 的视频？`;
    if (!confirmGenerate(label, 1)) return;
    setBusy(`generate:${shot.index}`);
    try {
      const data = await viralCloneShotVideoAction(taskId, {
        action: "generate",
        shot_index: shot.index,
        provider,
      });
      setView(data.view);
      toast({
        tone: "info",
        title: `镜头 ${shot.index} 已提交`,
        description: `${data.submitted_tasks} 个任务，预计消耗 ${data.points} 点。其他镜头不受影响。`,
      });
    } catch (cause) {
      toast({ tone: "error", title: "提交失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  async function refresh() {
    setBusy("refresh");
    try {
      const data = await viralCloneShotVideoAction(taskId, { action: "refresh" });
      setView(data.view);
    } catch (cause) {
      toast({ tone: "error", title: "刷新失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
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
        <h1 className="mt-2 text-[20px] font-semibold text-ink-strong">逐镜视频</h1>
        <p className="mt-3 rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
          {error || "还不能生成视频。请先保存改写方案、绑定商品并生成关键帧。"}
        </p>
      </section>
    );
  }

  const noProvider = providers.length === 0;
  const pendingKeyframes = view.shots.length - keyframeReadyCount;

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
              返回关键帧
            </Link>
            <Link
              href={`/console/records/viral-clone/${taskId}/audio`}
              className="text-brand hover:text-brand-strong"
            >
              配音与字幕 →
            </Link>
            <Link
              href={`/console/records/viral-clone/${taskId}/assembly`}
              className="text-brand hover:text-brand-strong"
            >
              成片组装 →
            </Link>
          </div>
          <h1 className="mt-2 text-[20px] font-semibold text-ink-strong">逐镜图生视频</h1>
          <p className="mt-1 text-[13px] text-ink-muted">
            以每镜选用的关键帧作为首帧，生成 {view.duration_seconds} 秒竖屏片段；失败可单独重试，重做只替换该镜。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-surface-muted px-3 py-1 text-[11px] text-ink-muted">
            Run #{view.video_run_id ?? "未创建"}
          </span>
          <span className="rounded-full bg-brand-soft px-3 py-1 text-[11px] text-brand-strong">
            {view.ready_count}/{view.shots.length} 镜完成
          </span>
          {view.generating_count ? (
            <span className="rounded-full bg-warning-soft px-3 py-1 text-[11px] text-warning">
              {view.generating_count} 镜生成中
            </span>
          ) : null}
          <Button
            type="button"
            variant="brand"
            size="md"
            disabled={!missing.length || Boolean(busy) || generating || noProvider}
            onClick={() => void generateMissing()}
          >
            {busy === "missing" ? "提交中…" : `生成缺失镜头（${missing.length}）`}
          </Button>
          {generating ? (
            <Button
              type="button"
              variant="outline"
              size="md"
              disabled={Boolean(busy)}
              onClick={() => void refresh()}
            >
              刷新
            </Button>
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

      {error ? (
        <p className="mt-3 rounded-[10px] border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] text-danger">
          {error}
        </p>
      ) : null}

      <div className="mt-4 grid gap-3 rounded-[12px] border border-hairline bg-surface-muted/30 p-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div>
          <p className="text-[12px] font-medium text-ink-strong">
            商品：{view.product_title || "未绑定"}
          </p>
          <p className="mt-1 text-[11px] leading-5 text-ink-dim">
            {view.duration_seconds} 秒/镜 · 9:16 · 每镜 {view.points_per_video} 点 · 关键帧可用{" "}
            {keyframeReadyCount}/{view.shots.length} 镜。第一次生成用掉的关键帧会记录在该镜上，关键帧更换后标记「关键帧已换」。
          </p>
          <p className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
            <span className="text-ink-muted">视频服务商</span>
            <select
              value={provider}
              onChange={(event) => setProvider(event.target.value)}
              disabled={noProvider}
              className="h-8 min-w-[180px] rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink-strong outline-none focus:border-brand"
            >
              {providers.length ? (
                providers.map((item) => (
                  <option key={item.id} value={item.provider}>
                    {item.name}（{item.model}）
                  </option>
                ))
              ) : (
                <option value="">后台未启用视频服务商</option>
              )}
            </select>
          </p>
        </div>
        <div className="text-[11px] leading-5 text-ink-dim">
          {pendingKeyframes > 0 ? (
            <p className="rounded-[8px] border border-amber-200 bg-amber-50 px-2 py-1.5 text-amber-800">
              还有 {pendingKeyframes} 镜没有可用关键帧，先到关键帧页生成并选用。
            </p>
          ) : (
            <p className="rounded-[8px] border border-emerald-200 bg-emerald-50 px-2 py-1.5 text-emerald-700">
              所有镜头已有可用关键帧。
            </p>
          )}
          {noProvider ? (
            <p className="mt-2 rounded-[8px] border border-amber-200 bg-amber-50 px-2 py-1.5 text-amber-800">
              后台还没有启用的视频服务商，配置后才能提交 i2v。
            </p>
          ) : null}
        </div>
      </div>

      <div className="mt-3 grid gap-3 xl:grid-cols-2">
        {view.shots.map((shot) => (
          <ShotVideoCard
            key={shot.index}
            shot={shot}
            points={view.points_per_video}
            duration={view.duration_seconds}
            providerReady={!noProvider && Boolean(provider)}
            busy={Boolean(busy)}
            onGenerate={() => void generateShot(shot)}
          />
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
