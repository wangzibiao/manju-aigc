"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import {
  errorMessage,
  viralCloneKeyframeAction,
  viralCloneKeyframes,
} from "@/lib/api";
import {
  keyframeStatusLabel,
  type KeyframeCandidate,
  type KeyframeShot,
  type ViralCloneKeyframeView,
} from "@/lib/viral-clone-keyframes";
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

function CandidateCard({
  shot,
  candidate,
  busy,
  onSelect,
}: {
  shot: KeyframeShot;
  candidate: KeyframeCandidate;
  busy: boolean;
  onSelect: () => void;
}) {
  const selected = shot.selected_task_id === candidate.task_id;
  return (
    <button
      type="button"
      disabled={busy || !candidate.url}
      onClick={onSelect}
      className={cn(
        "group relative overflow-hidden rounded-[10px] border bg-surface-muted text-left transition",
        selected ? "border-brand ring-2 ring-brand/20" : "border-hairline hover:border-brand/50",
        !candidate.url && "cursor-wait",
      )}
    >
      {candidate.url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={candidate.url}
          alt={`镜头 ${shot.index} 候选 ${candidate.variant}`}
          className="aspect-[9/16] w-full object-cover"
        />
      ) : (
        <span className="grid aspect-[9/16] w-full place-items-center text-[11px] text-ink-dim">
          {candidate.state === "running" || candidate.state === "queued" ? "生成中…" : candidate.state}
        </span>
      )}
      <span className="absolute left-1.5 top-1.5 rounded-full bg-black/55 px-2 py-0.5 text-[10px] text-white">
        候选 {String.fromCharCode(64 + candidate.variant)}
      </span>
      {selected ? (
        <span className="absolute right-1.5 top-1.5 rounded-full bg-brand px-2 py-0.5 text-[10px] text-white">
          已选用
        </span>
      ) : null}
      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent px-2 py-1.5 text-[10px] text-white/90">
        #{candidate.task_id}
        {candidate.url ? " · 点击选用" : ""}
      </span>
    </button>
  );
}

function ShotCard({
  shot,
  points,
  busy,
  onGenerate,
  onSelect,
}: {
  shot: KeyframeShot;
  points: number;
  busy: boolean;
  onGenerate: () => void;
  onSelect: (candidate: KeyframeCandidate) => void;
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
              方案已改
            </span>
          ) : null}
          <span className={cn("rounded-full px-2 py-0.5 text-[10px]", STATUS_TONE[shot.status])}>
            {keyframeStatusLabel(shot.status)}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || shot.status === "generating"}
            onClick={onGenerate}
          >
            {shot.candidates.length ? "重生成 2 张" : "生成 2 张"}
          </Button>
        </div>
      </div>

      {shot.error ? (
        <p className="mt-2 rounded-[8px] bg-danger-soft px-2 py-1.5 text-[11px] text-danger">
          {shot.error}
        </p>
      ) : null}

      <div className="mt-2 grid grid-cols-2 gap-2">
        {shot.candidates.map((candidate) => (
          <CandidateCard
            key={candidate.task_id}
            shot={shot}
            candidate={candidate}
            busy={busy}
            onSelect={() => onSelect(candidate)}
          />
        ))}
        {!shot.candidates.length ? (
          <p className="col-span-2 rounded-[8px] border border-dashed border-hairline px-3 py-6 text-center text-[11px] text-ink-dim">
            还没有候选关键帧。生成后会产出 2 张，每张 {points} 点。
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function ViralCloneKeyframes({ taskId }: { taskId: number }) {
  const { toast } = useToast();
  const [view, setView] = useState<ViralCloneKeyframeView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    viralCloneKeyframes(taskId)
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

  const generating = (view?.generating_count ?? 0) > 0;

  useEffect(() => {
    if (!generating || busy) return;
    const timer = window.setInterval(() => {
      viralCloneKeyframeAction(taskId, { action: "refresh" })
        .then((data) => setView(data.view))
        .catch(() => undefined);
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [generating, busy, taskId]);

  const missing = useMemo(
    () => (view?.shots ?? []).filter((shot) => !shot.candidates.length && shot.status !== "generating"),
    [view],
  );

  function confirmGenerate(label: string, count: number): boolean {
    if (!view) return false;
    const points = count * view.candidates_per_shot * view.points_per_image;
    return window.confirm(
      `${label}\n将提交 ${count * view.candidates_per_shot} 张图片，预计消耗 ${points} 点。是否继续？`,
    );
  }

  async function generateMissing() {
    if (!view || !missing.length) return;
    if (!confirmGenerate(`为 ${missing.length} 个镜头生成候选关键帧？`, missing.length)) return;
    setBusy("missing");
    try {
      const data = await viralCloneKeyframeAction(taskId, { action: "generate", missing: true });
      setView(data.view);
      toast({
        tone: "info",
        title: "已提交关键帧生成",
        description: `${data.submitted_tasks} 张候选，预计消耗 ${data.points} 点；完成后自动刷新。`,
      });
    } catch (cause) {
      toast({ tone: "error", title: "提交失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  async function generateShot(shot: KeyframeShot) {
    if (!view) return;
    if (!confirmGenerate(`重新生成镜头 ${shot.index} 的 2 张候选？`, 1)) return;
    setBusy(`generate:${shot.index}`);
    try {
      const data = await viralCloneKeyframeAction(taskId, {
        action: "generate",
        shot_index: shot.index,
      });
      setView(data.view);
      toast({
        tone: "info",
        title: `镜头 ${shot.index} 已提交`,
        description: `${data.submitted_tasks} 张候选，预计消耗 ${data.points} 点。其他镜头不受影响。`,
      });
    } catch (cause) {
      toast({ tone: "error", title: "提交失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  async function select(shot: KeyframeShot, candidate: KeyframeCandidate) {
    if (!view) return;
    setBusy(`select:${shot.index}:${candidate.task_id}`);
    try {
      const data = await viralCloneKeyframeAction(taskId, {
        action: "select",
        shot_index: shot.index,
        task_id: candidate.task_id,
      });
      setView(data.view);
      toast({ tone: "success", title: `镜头 ${shot.index} 已选用该关键帧` });
    } catch (cause) {
      toast({ tone: "error", title: "选用失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  async function refresh() {
    setBusy("refresh");
    try {
      const data = await viralCloneKeyframeAction(taskId, { action: "refresh" });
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
        <Link href={`/console/records/viral-clone/${taskId}`} className="text-[12px] text-brand hover:text-brand-strong">
          ‹ 返回改写方案
        </Link>
        <h1 className="mt-2 text-[20px] font-semibold text-ink-strong">关键帧</h1>
        <p className="mt-3 rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
          {error || "还不能生成关键帧。请先保存改写方案、绑定商品并上传商品图。"}
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-[14px] border border-hairline bg-surface p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3 text-[12px]">
            <Link href={`/console/records/viral-clone/${taskId}`} className="text-brand hover:text-brand-strong">
              ‹ 返回改写方案
            </Link>
            <Link
              href={`/console/records/viral-clone/${taskId}/videos`}
              className="text-brand hover:text-brand-strong"
            >
              逐镜视频 →
            </Link>
          </div>
          <h1 className="mt-2 text-[20px] font-semibold text-ink-strong">逐镜关键帧</h1>
          <p className="mt-1 text-[13px] text-ink-muted">
            每镜生成 2 张候选，商品外观以参考图为准；只重生成单镜，不重跑整条视频。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-surface-muted px-3 py-1 text-[11px] text-ink-muted">
            Run #{view.keyframe_run_id ?? "未创建"}
          </span>
          <span className="rounded-full bg-brand-soft px-3 py-1 text-[11px] text-brand-strong">
            {view.ready_count}/{view.shots.length} 镜可选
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
            disabled={!missing.length || Boolean(busy) || generating}
            onClick={() => void generateMissing()}
          >
            {busy === "missing" ? "提交中…" : `生成缺失镜头（${missing.length}）`}
          </Button>
          {generating ? (
            <Button type="button" variant="outline" size="md" disabled={Boolean(busy)} onClick={() => void refresh()}>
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
              index === 3
                ? "bg-brand-soft font-medium text-brand-strong"
                : index < 3
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-surface-muted text-ink-dim",
            )}
          >
            {index < 3 ? "✓ " : ""}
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
            商品：{view.product?.title ?? "未绑定"}
          </p>
          <p className="mt-1 text-[11px] leading-5 text-ink-dim">
            一致性参考 {view.reference_urls.length} 张 · 每张 {view.points_per_image} 点 · 每镜{" "}
            {view.candidates_per_shot} 个候选。关键帧严格保持商品款式、颜色、材质与数量。
          </p>
        </div>
        <div className="flex gap-2">
          {view.reference_urls.slice(0, 3).map((url) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={url}
              src={url}
              alt="商品参考图"
              className="size-16 rounded-[8px] border border-hairline object-cover"
            />
          ))}
        </div>
      </div>

      <div className="mt-3 grid gap-3 xl:grid-cols-2">
        {view.shots.map((shot) => (
          <ShotCard
            key={shot.index}
            shot={shot}
            points={view.points_per_image}
            busy={Boolean(busy)}
            onGenerate={() => void generateShot(shot)}
            onSelect={(candidate) => void select(shot, candidate)}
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
