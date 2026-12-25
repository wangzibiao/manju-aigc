"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import {
  errorMessage,
  viralCloneKeyframeAction,
  viralCloneRecipe,
  viralCloneRecipeAction,
} from "@/lib/api";
import {
  RECIPE_STAGE_KEYS,
  recipeActionLabel,
  recipeCheckpointStatusLabel,
  recipeStageLabel,
  recipeStageStatusLabel,
  type RecipeAction,
  type RecipeCheckpoint,
  type RecipeCheckpointKey,
  type RecipeQaView,
  type RecipeStage,
  type RecipeStageKey,
  type ViralCloneRecipeView,
} from "@/lib/viral-clone-recipe";
import { cn } from "@/lib/utils";

const STATUS_TONE: Record<string, string> = {
  done: "bg-emerald-50 text-emerald-700",
  ready: "bg-brand-soft text-brand-strong",
  running: "bg-amber-50 text-amber-700",
  blocked: "bg-surface-muted text-ink-dim",
  failed: "bg-danger-soft text-danger",
  pending: "bg-surface-muted text-ink-dim",
};

const STAGE_CONFIRM: Record<RecipeAction, string> = {
  understand: "将解析原片并调用转写/画面理解服务，可能产生外部调用费用。是否继续？",
  plan: "将调用文案模型为每镜改写口播；未配置模型时使用规则兜底脚本。是否继续？",
  keyframes: "将按每镜 2 个候选生成关键帧，可能扣点。是否继续？",
  videos: "将把每镜关键帧提交 i2v 生成 5 秒视频，按视频点数扣点。是否继续？",
  audio: "将逐镜调用语音合成生成配音与逐句字幕，可能扣点。是否继续？",
  assemble: "将用本地 ffmpeg 合成 9:16 成片并烧录字幕。是否继续？",
  qa: "将逐镜抽帧检查商品一致性、文字与人物异常，并生成交付记录与分镜表。是否继续？",
  review: "将提交人工复核结论。是否继续？",
  confirm: "确认该人工检查点？",
  return: "确认退回该步骤？",
  refresh: "将刷新关键帧与逐镜视频状态。是否继续？",
};

const CHECKPOINT_TONE: Record<string, string> = {
  ready: "bg-brand-soft text-brand-strong",
  confirmed: "bg-emerald-50 text-emerald-700",
  returned: "bg-amber-50 text-amber-700",
  pending: "bg-surface-muted text-ink-dim",
};

function downloadText(name: string, text: string) {
  if (!text) return;
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function clock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return `${minutes}:${rest.toFixed(1).padStart(4, "0")}`;
}

function QaPanel({
  taskId,
  qa,
  busy,
  channels,
  channel,
  onChannel,
  onReQa,
  onReview,
}: {
  taskId: number;
  qa: RecipeQaView;
  busy: boolean;
  channels: ViralCloneRecipeView["channels"];
  channel: string;
  onChannel: (value: string) => void;
  onReQa: () => void;
  onReview: (verdict: "pass" | "fail", failedShots: number[], note: string) => Promise<void>;
}) {
  const passedCount = qa.checks.filter((item) => item.passed).length;
  const [reviewNote, setReviewNote] = useState("");
  const [failedShots, setFailedShots] = useState<number[]>([]);
  const human = qa.human;
  const firstPass = qa.first_pass;
  const toggleFailedShot = (index: number) => {
    setFailedShots((current) =>
      current.includes(index) ? current.filter((item) => item !== index) : [...current, index],
    );
  };
  return (
    <div className="mt-5 rounded-[12px] border border-hairline bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-semibold text-ink-strong">交付与分镜表</h2>
          <p className="mt-0.5 text-[11px] text-ink-muted">
            交付 #{qa.deliverable_id ?? "—"} · 质检 {passedCount}/{qa.checks.length} 项通过 ·{" "}
            人工{human ? (human.verdict === "pass" ? "通过" : "不通过") : "待确认"}
            {qa.duration_sec ? ` · ${qa.duration_sec.toFixed(2)} 秒` : ""}
            {qa.channel ? ` · 渠道 ${qa.channel_label || qa.channel}` : ""}
            {firstPass
              ? ` · 首版通过率 ${firstPass.rate === null ? "—" : `${firstPass.rate}%`}（${firstPass.passed}/${firstPass.reviewed}）`
              : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={qa.video_url || undefined}
            download={qa.video_url ? `viral-clone-${taskId}.mp4` : undefined}
            className={cn(
              "inline-flex h-8 items-center rounded-[8px] border border-hairline px-3 text-[12px]",
              qa.video_url
                ? "text-ink-strong hover:border-brand hover:text-brand"
                : "pointer-events-none text-ink-dim opacity-60",
            )}
            aria-disabled={!qa.video_url}
          >
            下载成片
          </a>
          <a
            href={qa.cover_url || undefined}
            download={qa.cover_url ? `viral-clone-${taskId}-cover.jpg` : undefined}
            className={cn(
              "inline-flex h-8 items-center rounded-[8px] border border-hairline px-3 text-[12px]",
              qa.cover_url
                ? "text-ink-strong hover:border-brand hover:text-brand"
                : "pointer-events-none text-ink-dim opacity-60",
            )}
            aria-disabled={!qa.cover_url}
          >
            下载封面
          </a>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!qa.storyboard_md}
            onClick={() => downloadText(`viral-clone-${taskId}-storyboard.md`, qa.storyboard_md)}
          >
            分镜表 MD
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!qa.storyboard_csv}
            onClick={() => downloadText(`viral-clone-${taskId}-storyboard.csv`, qa.storyboard_csv)}
          >
            分镜表 CSV
          </Button>
        </div>
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-[220px_minmax(0,1fr)]">
        <div className="rounded-[10px] border border-hairline bg-black/90 p-1.5">
          {qa.video_url ? (
            <video
              key={qa.video_url}
              src={qa.video_url}
              poster={qa.cover_url || undefined}
              controls
              playsInline
              preload="metadata"
              className="mx-auto aspect-[9/16] max-h-[420px] w-full rounded-[6px] object-contain"
            />
          ) : (
            <p className="px-3 py-10 text-center text-[11px] text-white/60">还没有成片</p>
          )}
        </div>

        <div className="grid content-start gap-3">
          <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-hairline px-2.5 py-2 text-[11px] text-ink-muted">
            <span>交付渠道</span>
            <select
              value={channel || qa.channel}
              onChange={(event) => onChannel(event.target.value)}
              disabled={busy}
              className="h-7 rounded-[7px] border border-hairline bg-surface px-2 text-[11px] text-ink-strong"
            >
              {channels.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
              {channel && !channels.some((item) => item.id === channel) ? (
                <option value={channel}>{qa.channel_label || channel}（已停用）</option>
              ) : null}
            </select>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy || !channel || channel === qa.channel}
              onClick={onReQa}
            >
              按所选渠道重新质检
            </Button>
            <span>生成后按渠道比例、分辨率、时长与体积自动校验</span>
          </div>
          <ul className="grid gap-1">
            {qa.checks.map((check) => (
              <li
                key={check.key}
                className={cn(
                  "flex flex-wrap items-center justify-between gap-2 rounded-[8px] border px-2.5 py-1.5 text-[11px]",
                  check.passed
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border-danger/30 bg-danger-soft text-danger",
                )}
              >
                <span className="font-medium">
                  {check.passed ? "✓" : "✕"} {check.label}
                </span>
                <span className="opacity-80">{check.detail}</span>
              </li>
            ))}
          </ul>

          <div className="rounded-[10px] border border-hairline p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[12px] font-semibold text-ink-strong">逐镜质检</h3>
              <span className="text-[11px] text-ink-muted">
                {qa.shots.length
                  ? `${qa.shots.length} 镜 · ${qa.shots.filter((shot) => shot.status === "failed").length} 镜不通过`
                  : qa.vision
                    ? "模型未返回逐镜结果"
                    : "未配置视觉模型，未自动检查商品/文字/人物"}
              </span>
            </div>
            {qa.shots.length ? (
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {qa.shots.map((shot) => (
                  <figure
                    key={shot.index}
                    className={cn(
                      "overflow-hidden rounded-[8px] border",
                      shot.status === "failed"
                        ? "border-danger/40 bg-danger-soft/40"
                        : "border-hairline bg-surface-muted/40",
                    )}
                  >
                    {shot.frame_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={shot.frame_url}
                        alt={`镜头 ${shot.index} 截帧`}
                        className="aspect-[9/16] w-full object-cover"
                        loading="lazy"
                      />
                    ) : (
                      <div className="flex aspect-[9/16] items-center justify-center text-[11px] text-ink-dim">
                        截帧失败
                      </div>
                    )}
                    <figcaption className="space-y-0.5 p-2 text-[11px]">
                      <p className="font-medium text-ink-strong">
                        镜头 {shot.index} ·{" "}
                        {shot.status === "passed"
                          ? "通过"
                          : shot.status === "failed"
                            ? "不通过"
                            : "未检查"}
                      </p>
                      <p className="text-ink-muted">{shot.note || "无异常"}</p>
                    </figcaption>
                  </figure>
                ))}
              </div>
            ) : null}
          </div>

          <div className="rounded-[10px] border border-hairline p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[12px] font-semibold text-ink-strong">人工复核</h3>
              <span className="text-[11px] text-ink-muted">
                {human
                  ? `${human.verdict === "pass" ? "人工通过" : "人工不通过"}${
                      human.note ? ` · ${human.note}` : ""
                    }`
                  : "自动质检通过后需人工确认，不通过请定位到镜"}
              </span>
            </div>
            {qa.shots.length ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {qa.shots.map((shot) => (
                  <button
                    key={shot.index}
                    type="button"
                    onClick={() => toggleFailedShot(shot.index)}
                    className={cn(
                      "rounded-[6px] border px-2 py-1 text-[11px]",
                      failedShots.includes(shot.index)
                        ? "border-danger bg-danger-soft text-danger"
                        : "border-hairline text-ink-muted hover:border-brand hover:text-brand",
                    )}
                  >
                    镜头 {shot.index}
                    {failedShots.includes(shot.index) ? " ✓" : ""}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                value={reviewNote}
                onChange={(event) => setReviewNote(event.target.value)}
                placeholder="复核备注（不通过时请勾选镜头或填写原因）"
                className="h-8 min-w-[220px] flex-1 rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink-strong outline-none focus:border-brand"
              />
              <Button
                type="button"
                size="sm"
                disabled={busy || !qa.passed || human?.verdict === "pass"}
                onClick={() => onReview("pass", [], reviewNote)}
              >
                人工通过
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={
                  busy ||
                  human?.verdict === "fail" ||
                  (!failedShots.length && !reviewNote.trim())
                }
                onClick={() => onReview("fail", failedShots, reviewNote)}
              >
                人工不通过
              </Button>
            </div>
            <p className="mt-2 text-[11px] text-ink-dim">
              首版人工通过率：
              {firstPass && firstPass.reviewed
                ? `${firstPass.rate}%（${firstPass.passed}/${firstPass.reviewed} 条视频首次人工判定）`
                : "暂无人工判定记录"}
            </p>
          </div>

          <div className="overflow-x-auto rounded-[10px] border border-hairline">
            <table className="w-full min-w-[720px] border-collapse text-left text-[11px]">
              <thead className="bg-surface-muted/60 text-ink-dim">
                <tr>
                  <th className="px-2 py-1.5 font-medium">镜号</th>
                  <th className="px-2 py-1.5 font-medium">时间</th>
                  <th className="px-2 py-1.5 font-medium">景别</th>
                  <th className="px-2 py-1.5 font-medium">角色</th>
                  <th className="px-2 py-1.5 font-medium">画面</th>
                  <th className="px-2 py-1.5 font-medium">口播 / 字幕</th>
                  <th className="px-2 py-1.5 font-medium">花字</th>
                  <th className="px-2 py-1.5 font-medium">卖点</th>
                </tr>
              </thead>
              <tbody>
                {qa.storyboard.map((row) => (
                  <tr key={row.index} className="border-t border-hairline align-top">
                    <td className="px-2 py-1.5 text-ink-strong">{row.index}</td>
                    <td className="px-2 py-1.5 text-ink-muted">
                      {clock(row.start)}–{clock(row.end)}
                    </td>
                    <td className="px-2 py-1.5 text-ink-muted">{row.shot_size || "—"}</td>
                    <td className="px-2 py-1.5 text-ink-muted">{row.role || "—"}</td>
                    <td className="px-2 py-1.5 text-ink-muted">{row.visual || "—"}</td>
                    <td className="px-2 py-1.5 text-ink-strong">{row.script || "—"}</td>
                    <td className="px-2 py-1.5 text-ink-muted">{row.text_overlay || "—"}</td>
                    <td className="px-2 py-1.5 text-ink-muted">
                      {row.selling_points.join("、") || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!qa.storyboard.length ? (
            <p className="text-[11px] text-ink-dim">当前交付没有分镜表。</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function ViralCloneRecipe({ taskId }: { taskId: number }) {
  const { toast } = useToast();
  const [view, setView] = useState<ViralCloneRecipeView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [productId, setProductId] = useState<number | "">("");
  const [videoProvider, setVideoProvider] = useState("");
  const [ttsProvider, setTtsProvider] = useState("");
  const [voice, setVoice] = useState("");
  const [channel, setChannel] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    viralCloneRecipe(taskId)
      .then((data) => {
        if (cancelled) return;
        setView(data);
        setProductId(data.product_id ?? "");
        setVideoProvider(data.video_providers[0]?.provider ?? "");
        setTtsProvider(data.tts_providers[0]?.provider ?? "");
        setVoice(data.tts_providers[0]?.voice ?? "");
        setChannel(data.qa?.channel || data.channel);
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

  const voiceOptions = useMemo(() => {
    return view?.tts_providers.find((item) => item.provider === ttsProvider)?.voices ?? [];
  }, [view, ttsProvider]);

  function applyView(data: ViralCloneRecipeView) {
    setView(data);
    if (data.product_id !== null) setProductId(data.product_id);
  }

  async function run(action: RecipeAction, options: { channel?: string } = {}) {
    if (!view) return;
    const stage = view.stages.find((item) => item.action === action);
    if (stage?.paid && !window.confirm(STAGE_CONFIRM[action])) return;
    setBusy(true);
    setError("");
    try {
      const data = await viralCloneRecipeAction(taskId, {
        action,
        confirm: true,
        ...(action === "plan" && productId ? { product_id: productId } : {}),
        ...(action === "videos" && videoProvider ? { provider: videoProvider } : {}),
        ...(action === "audio" && ttsProvider ? { tts_provider: ttsProvider } : {}),
        ...(action === "audio" && voice ? { voice } : {}),
        ...(action === "qa" && (options.channel || channel)
          ? { channel: options.channel || channel }
          : {}),
      });
      applyView(data.view);
      toast({ tone: "success", title: recipeActionLabel(action) || "操作完成", description: data.message });
    } catch (cause) {
      toast({ tone: "error", title: "执行失败", description: errorMessage(cause) });
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function reviewQa(verdict: "pass" | "fail", failedShots: number[], note: string) {
    setBusy(true);
    setError("");
    try {
      const data = await viralCloneRecipeAction(taskId, {
        action: "review",
        verdict,
        failed_shots: failedShots,
        note,
      });
      applyView(data.view);
      toast({
        tone: verdict === "pass" ? "success" : "warning",
        title: verdict === "pass" ? "人工复核通过" : "人工复核不通过",
        description: data.message,
      });
    } catch (cause) {
      toast({ tone: "error", title: "复核失败", description: errorMessage(cause) });
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    setBusy(true);
    setError("");
    try {
      const data = await viralCloneRecipeAction(taskId, { action: "refresh" });
      applyView(data.view);
      toast({ tone: "success", title: "状态已刷新", description: data.message });
    } catch (cause) {
      toast({ tone: "error", title: "刷新失败", description: errorMessage(cause) });
    } finally {
      setBusy(false);
    }
  }

  async function reload(silent = true) {
    try {
      const data = await viralCloneRecipe(taskId);
      applyView(data);
    } catch (cause) {
      if (!silent) toast({ tone: "error", title: "读取失败", description: errorMessage(cause) });
    }
  }

  async function confirmCheckpoint(checkpoint: RecipeCheckpointKey) {
    setBusy(true);
    setError("");
    try {
      const data = await viralCloneRecipeAction(taskId, { action: "confirm", checkpoint });
      applyView(data.view);
      toast({ tone: "success", title: "检查点已确认", description: data.message });
    } catch (cause) {
      toast({ tone: "error", title: "确认失败", description: errorMessage(cause) });
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function returnStage(target: RecipeStageKey) {
    if (
      !window.confirm(
        `退回「${recipeStageLabel(target)}」？下游人工确认会被重置，需要重新确认。是否继续？`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      const data = await viralCloneRecipeAction(taskId, { action: "return", target_stage: target });
      applyView(data.view);
      toast({ tone: "success", title: "已退回单步", description: data.message });
    } catch (cause) {
      toast({ tone: "error", title: "退回失败", description: errorMessage(cause) });
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function pickKeyframe(shotIndex: number, candidateTaskId: number) {
    setBusy(true);
    try {
      await viralCloneKeyframeAction(taskId, {
        action: "select",
        shot_index: shotIndex,
        task_id: candidateTaskId,
      });
      await reload();
      toast({ tone: "success", title: "已选用候选", description: `镜头 ${shotIndex} 已切换关键帧` });
    } catch (cause) {
      toast({ tone: "error", title: "选用失败", description: errorMessage(cause) });
    } finally {
      setBusy(false);
    }
  }

  async function regenKeyframe(shotIndex: number) {
    if (!window.confirm(`重做镜头 ${shotIndex} 的关键帧（提交 2 个候选，可能扣点）？`)) return;
    setBusy(true);
    try {
      await viralCloneKeyframeAction(taskId, {
        action: "generate",
        shot_index: shotIndex,
        force: true,
      });
      await reload();
      toast({ tone: "success", title: "已提交重做", description: `镜头 ${shotIndex} 关键帧生成中` });
    } catch (cause) {
      toast({ tone: "error", title: "重做失败", description: errorMessage(cause) });
    } finally {
      setBusy(false);
    }
  }

  function scrollToCheckpoint(key: RecipeCheckpointKey) {
    document.getElementById(`checkpoint-${key}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  if (loading) {
    return (
      <section className="rounded-[14px] border border-hairline bg-surface p-5 sm:p-7">
        <Skeleton className="h-6 w-44" />
        <Skeleton className="mt-4 h-80 w-full" />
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
        <h1 className="mt-2 text-[20px] font-semibold text-ink-strong">端到端 Recipe</h1>
        <p className="mt-3 rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
          {error || "还没有可执行的爆款复刻任务。"}
        </p>
      </section>
    );
  }

  const completed = view.stages.filter((stage) => stage.status === "done").length;
  const activeNext = view.stages.find((stage) => stage.action === view.next_action);
  const nextCheckpoint = view.checkpoints.find((item) => item.key === view.next_checkpoint);

  return (
    <section className="rounded-[14px] border border-hairline bg-surface p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3 text-[12px]">
            <Link
              href={`/console/records/viral-clone/${taskId}`}
              className="text-brand hover:text-brand-strong"
            >
              ‹ 改写方案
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
              配音字幕
            </Link>
            <Link
              href={`/console/records/viral-clone/${taskId}/assembly`}
              className="text-brand hover:text-brand-strong"
            >
              成片组装
            </Link>
          </div>
          <h1 className="mt-2 text-[20px] font-semibold text-ink-strong">端到端 Recipe</h1>
          <p className="mt-1 max-w-3xl text-[13px] text-ink-muted">
            爆款链接 + 商品 → 分镜理解 → 改写方案 → 关键帧 / i2v / 配音 → 成片 → 质检交付。每一步可单独执行、回退与刷新；付费步骤执行前会二次确认。
          </p>
          <p className="mt-1 truncate text-[11px] text-ink-dim">原片：{view.source_url}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-surface-muted px-3 py-1 text-[11px] text-ink-muted">
            Recipe Run #{view.run_id ?? "未创建"}
          </span>
          <span
            className={cn(
              "rounded-full px-3 py-1 text-[11px]",
              view.status === "succeeded"
                ? "bg-emerald-50 text-emerald-700"
                : view.status === "failed"
                  ? "bg-danger-soft text-danger"
                  : view.status === "running"
                    ? "bg-amber-50 text-amber-700"
                    : "bg-surface-muted text-ink-dim",
            )}
          >
            {view.status === "succeeded"
              ? "已交付"
              : view.status === "failed"
                ? "执行失败"
                : view.status === "running"
                  ? "执行中"
                  : "进行中"}
          </span>
          <span className="rounded-full bg-brand-soft px-3 py-1 text-[11px] text-brand-strong">
            {completed}/{RECIPE_STAGE_KEYS.length} 阶段完成
          </span>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void refresh()}>
            {busy ? "处理中…" : "刷新状态"}
          </Button>
        </div>
      </div>

      {view.blockers.length ? (
        <div className="mt-3 rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
          <p className="font-medium">当前缺口</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {Array.from(new Set(view.blockers)).map((item) => (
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

      <CheckpointSection
        taskId={taskId}
        view={view}
        busy={busy}
        onConfirm={confirmCheckpoint}
        onReturn={returnStage}
        onPick={pickKeyframe}
        onRegen={regenKeyframe}
      />

      <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_260px]">
        <ol className="grid gap-2">
          {view.stages.map((stage, index) => (
            <StageRow
              key={stage.key}
              stage={stage}
              index={index}
              busy={busy}
              productId={productId}
              productOptions={view.product_options}
              videoProviders={view.video_providers}
              videoProvider={videoProvider}
              ttsProviders={view.tts_providers}
              ttsProvider={ttsProvider}
              voice={voice}
              voiceOptions={voiceOptions}
              channels={view.channels}
              channel={channel}
              onChannel={setChannel}
              onProduct={setProductId}
              onVideoProvider={setVideoProvider}
              onTtsProvider={(value) => {
                setTtsProvider(value);
                const option = view.tts_providers.find((item) => item.provider === value);
                setVoice(option?.voice ?? "");
              }}
              onVoice={setVoice}
              onRun={run}
            />
          ))}
        </ol>

        <aside className="grid content-start gap-2 rounded-[12px] border border-hairline bg-surface-muted/30 p-3 text-[11px] text-ink-muted">
          <div>
            <p className="text-ink-dim">商品</p>
            <p className="mt-0.5 text-[12px] font-medium text-ink-strong">
              {view.product_title || "未绑定"}
            </p>
            <p className="mt-0.5">{view.product_options.length} 个可选商品</p>
          </div>
          <div>
            <p className="text-ink-dim">交付渠道</p>
            <p className="mt-0.5 text-[12px] font-medium text-ink-strong">
              {view.channels.find((item) => item.id === channel)?.label ||
                view.channel_label ||
                "未选择"}
            </p>
            <p className="mt-0.5">{view.channels.length} 个启用视频渠道</p>
          </div>
          <div>
            <p className="text-ink-dim">进度</p>
            <p className="mt-0.5 text-[12px] text-ink-strong">
              关键帧 {view.keyframe_ready_count}/{view.shot_count} · 视频 {view.video_ready_count}/
              {view.shot_count} · 配音 {view.audio_ready_count}/{view.shot_count}
            </p>
          </div>
          <div>
            <p className="text-ink-dim">分镜理解</p>
            <p className="mt-0.5 text-[12px] text-ink-strong">
              {view.insight_status || "未理解"} · {view.shot_count} 镜
            </p>
          </div>
          <div>
            <p className="text-ink-dim">下一步</p>
            <p className="mt-0.5 text-[12px] text-ink-strong">
              {nextCheckpoint
                ? `确认${nextCheckpoint.label}`
                : activeNext
                  ? recipeStageLabel(activeNext.key)
                  : "等待处理"}
            </p>
            {nextCheckpoint && nextCheckpoint.status === "ready" ? (
              <p className="mt-0.5 text-amber-700">人工检查点待确认</p>
            ) : null}
          </div>
          {view.updated_at ? (
            <p className="text-ink-dim">
              最近更新：{new Date(view.updated_at).toLocaleString("zh-CN")}
            </p>
          ) : null}
          {nextCheckpoint ? (
            <Button
              type="button"
              variant="brand"
              size="md"
              disabled={busy}
              onClick={() => scrollToCheckpoint(nextCheckpoint.key)}
            >
              去确认{nextCheckpoint.label}
            </Button>
          ) : activeNext ? (
            <Button
              type="button"
              variant="brand"
              size="md"
              disabled={busy}
              onClick={() => void run(activeNext.action as RecipeAction)}
            >
              {busy ? "处理中…" : `下一步：${recipeActionLabel(activeNext.action)}`}
            </Button>
          ) : null}
        </aside>
      </div>

      {view.qa ? (
        <QaPanel
          taskId={taskId}
          qa={view.qa}
          busy={busy}
          channels={view.channels}
          channel={channel}
          onChannel={setChannel}
          onReQa={() => void run("qa", { channel })}
          onReview={reviewQa}
        />
      ) : null}

      <p className="mt-4 text-[11px] text-ink-dim">
        说明：质检阶段逐镜抽帧自动检查规格、字幕、结构与追溯，并检查商品一致性、文字与人物异常；视频交付仍需人工复核确认，未通过可定位到镜。所有付费步骤在后台配置服务商后才会产生实际调用。
      </p>
    </section>
  );
}

function StageRow({
  stage,
  index,
  busy,
  productId,
  productOptions,
  videoProviders,
  videoProvider,
  ttsProviders,
  ttsProvider,
  voice,
  voiceOptions,
  channels,
  channel,
  onProduct,
  onVideoProvider,
  onTtsProvider,
  onVoice,
  onChannel,
  onRun,
}: {
  stage: RecipeStage;
  index: number;
  busy: boolean;
  productId: number | "";
  productOptions: ViralCloneRecipeView["product_options"];
  videoProviders: ViralCloneRecipeView["video_providers"];
  videoProvider: string;
  ttsProviders: ViralCloneRecipeView["tts_providers"];
  ttsProvider: string;
  voice: string;
  voiceOptions: string[];
  channels: ViralCloneRecipeView["channels"];
  channel: string;
  onProduct: (value: number | "") => void;
  onVideoProvider: (value: string) => void;
  onTtsProvider: (value: string) => void;
  onVoice: (value: string) => void;
  onChannel: (value: string) => void;
  onRun: (action: RecipeAction) => void;
}) {
  const actionable = stage.status === "ready" && stage.action !== "";
  return (
    <li className="rounded-[10px] border border-hairline bg-surface px-3 py-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-muted text-[10px] font-medium text-ink-muted">
            {stage.status === "done" ? "✓" : index + 1}
          </span>
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 text-[12px] font-semibold text-ink-strong">
              {recipeStageLabel(stage.key)}
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-[10px] font-normal",
                  STATUS_TONE[stage.status],
                )}
              >
                {recipeStageStatusLabel(stage.status)}
              </span>
              {stage.paid ? (
                <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[10px] font-normal text-ink-dim">
                  付费步骤
                </span>
              ) : null}
            </p>
            <p className="mt-0.5 break-words text-[11px] text-ink-muted">{stage.detail}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {actionable && stage.action === "plan" ? (
            <select
              value={productId === "" ? "" : String(productId)}
              onChange={(event) =>
                onProduct(event.target.value ? Number(event.target.value) : "")
              }
              className="h-8 max-w-[220px] rounded-[8px] border border-hairline bg-surface px-2 text-[11px] text-ink-strong"
            >
              <option value="">选择商品</option>
              {productOptions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          ) : null}
          {actionable && stage.action === "videos" ? (
            <select
              value={videoProvider}
              onChange={(event) => onVideoProvider(event.target.value)}
              className="h-8 rounded-[8px] border border-hairline bg-surface px-2 text-[11px] text-ink-strong"
            >
              {videoProviders.length ? (
                videoProviders.map((item) => (
                  <option key={item.id} value={item.provider}>
                    {item.name}
                  </option>
                ))
              ) : (
                <option value="">未配置视频服务商</option>
              )}
            </select>
          ) : null}
          {actionable && stage.action === "audio" ? (
            <>
              <select
                value={ttsProvider}
                onChange={(event) => onTtsProvider(event.target.value)}
                className="h-8 rounded-[8px] border border-hairline bg-surface px-2 text-[11px] text-ink-strong"
              >
                {ttsProviders.length ? (
                  ttsProviders.map((item) => (
                    <option key={item.id} value={item.provider}>
                      {item.name}
                    </option>
                  ))
                ) : (
                  <option value="">未配置语音服务商</option>
                )}
              </select>
              <select
                value={voice}
                onChange={(event) => onVoice(event.target.value)}
                className="h-8 rounded-[8px] border border-hairline bg-surface px-2 text-[11px] text-ink-strong"
              >
                {voiceOptions.length ? (
                  voiceOptions.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))
                ) : (
                  <option value="">默认音色</option>
                )}
              </select>
            </>
          ) : null}
          {actionable && stage.action === "qa" ? (
            <select
              value={channel}
              onChange={(event) => onChannel(event.target.value)}
              disabled={busy}
              className="h-8 max-w-[200px] rounded-[8px] border border-hairline bg-surface px-2 text-[11px] text-ink-strong"
              title="交付渠道"
            >
              {channels.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          ) : null}
          {stage.action ? (
            <Button
              type="button"
              variant={stage.status === "ready" ? "brand" : "outline"}
              size="sm"
              disabled={busy || stage.status !== "ready"}
              onClick={() => void onRun(stage.action as RecipeAction)}
            >
              {recipeActionLabel(stage.action)}
            </Button>
          ) : null}
        </div>
      </div>
    </li>
  );
}

const CHECKPOINT_CONFIRM_TEXT: Record<RecipeCheckpointKey, string> = {
  plan: "确认分镜方案",
  keyframes: "确认关键帧挑选",
  final: "确认成片",
};

const CHECKPOINT_CARD_TONE: Record<string, string> = {
  ready: "border-brand/40",
  confirmed: "border-emerald-200",
  returned: "border-amber-300",
  pending: "border-hairline",
};

function CheckpointSection({
  taskId,
  view,
  busy,
  onConfirm,
  onReturn,
  onPick,
  onRegen,
}: {
  taskId: number;
  view: ViralCloneRecipeView;
  busy: boolean;
  onConfirm: (key: RecipeCheckpointKey) => void;
  onReturn: (target: RecipeStageKey) => void;
  onPick: (shotIndex: number, candidateTaskId: number) => void;
  onRegen: (shotIndex: number) => void;
}) {
  return (
    <div className="mt-4 grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[14px] font-semibold text-ink-strong">人工检查点</h2>
          <p className="mt-0.5 max-w-3xl text-[11px] text-ink-muted">
            分镜确认 → 关键帧挑选 → 成片确认。未确认前不提交下游付费步骤；可随时退回单步重做，已生成内容保留。
          </p>
        </div>
        {view.next_checkpoint ? (
          <span className="rounded-full bg-brand-soft px-3 py-1 text-[11px] text-brand-strong">
            待确认：
            {view.checkpoints.find((item) => item.key === view.next_checkpoint)?.label ?? ""}
          </span>
        ) : null}
      </div>
      {view.checkpoints.map((checkpoint) => (
        <CheckpointCard
          key={checkpoint.key}
          checkpoint={checkpoint}
          taskId={taskId}
          view={view}
          busy={busy}
          onConfirm={onConfirm}
          onReturn={onReturn}
          onPick={onPick}
          onRegen={onRegen}
        />
      ))}
    </div>
  );
}

function CheckpointCard({
  checkpoint,
  taskId,
  view,
  busy,
  onConfirm,
  onReturn,
  onPick,
  onRegen,
}: {
  checkpoint: RecipeCheckpoint;
  taskId: number;
  view: ViralCloneRecipeView;
  busy: boolean;
  onConfirm: (key: RecipeCheckpointKey) => void;
  onReturn: (target: RecipeStageKey) => void;
  onPick: (shotIndex: number, candidateTaskId: number) => void;
  onRegen: (shotIndex: number) => void;
}) {
  const ready = checkpoint.status === "ready";
  const returned = checkpoint.status === "returned";
  const confirmed = checkpoint.status === "confirmed";
  return (
    <section
      id={`checkpoint-${checkpoint.key}`}
      className={cn(
        "scroll-mt-4 rounded-[12px] border bg-surface p-3",
        CHECKPOINT_CARD_TONE[checkpoint.status],
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-ink-strong">
            {checkpoint.label}
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[10px] font-normal",
                CHECKPOINT_TONE[checkpoint.status],
              )}
            >
              {recipeCheckpointStatusLabel(checkpoint.status)}
            </span>
          </p>
          <p className="mt-0.5 break-words text-[11px] text-ink-muted">{checkpoint.description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {ready ? (
            <Button
              type="button"
              variant="brand"
              size="sm"
              disabled={busy}
              onClick={() => onConfirm(checkpoint.key)}
            >
              {CHECKPOINT_CONFIRM_TEXT[checkpoint.key]}
            </Button>
          ) : null}
          {confirmed && checkpoint.key === "plan" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onReturn("plan")}
            >
              退回改写
            </Button>
          ) : null}
          {confirmed && checkpoint.key === "keyframes" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onReturn("keyframes")}
            >
              退回挑帧
            </Button>
          ) : null}
          {confirmed && checkpoint.key === "final" ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => onReturn("videos")}
              >
                退回重做视频
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => onReturn("assemble")}
              >
                退回重新组装
              </Button>
            </>
          ) : null}
        </div>
      </div>

      <p className="mt-1 text-[11px] text-ink-dim">
        {checkpoint.detail}
        {checkpoint.at ? ` · ${new Date(checkpoint.at).toLocaleString("zh-CN")}` : ""}
        {returned && checkpoint.target ? ` · 退回到「${recipeStageLabel(checkpoint.target)}」` : ""}
        {checkpoint.note ? ` · 备注：${checkpoint.note}` : ""}
      </p>

      {checkpoint.key === "plan" ? <PlanCheckpointBody view={view} /> : null}
      {checkpoint.key === "keyframes" ? (
        <KeyframeCheckpointBody taskId={taskId} view={view} busy={busy} onPick={onPick} onRegen={onRegen} />
      ) : null}
      {checkpoint.key === "final" ? <FinalCheckpointBody taskId={taskId} view={view} /> : null}
    </section>
  );
}

function PlanCheckpointBody({ view }: { view: ViralCloneRecipeView }) {
  const shots = view.plan?.shots ?? [];
  if (!shots.length) {
    return <p className="mt-2 text-[11px] text-ink-dim">还没有改写方案，先执行「自动改写」。</p>;
  }
  return (
    <ol className="mt-2 grid max-h-[420px] gap-1.5 overflow-y-auto pr-1">
      {shots.map((row) => (
        <li key={row.index} className="rounded-[8px] border border-hairline px-2.5 py-1.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-ink-strong">镜 {row.index}</span>
            <span className="text-ink-dim">
              {clock(row.start)}–{clock(row.end)}
            </span>
            {row.shot_size ? (
              <span className="rounded-full bg-surface-muted px-1.5 py-0.5 text-[10px] text-ink-muted">
                {row.shot_size}
              </span>
            ) : null}
            {row.role ? (
              <span className="rounded-full bg-surface-muted px-1.5 py-0.5 text-[10px] text-ink-muted">
                {row.role}
              </span>
            ) : null}
            {!row.keep ? (
              <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">
                不保留原结构
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 break-words text-ink-strong">口播：{row.script || "—"}</p>
          <p className="break-words text-ink-muted">画面：{row.visual || "—"}</p>
          {row.text_overlay || row.selling_points.length ? (
            <p className="break-words text-ink-dim">
              {row.text_overlay ? `花字：${row.text_overlay}` : ""}
              {row.text_overlay && row.selling_points.length ? " · " : ""}
              {row.selling_points.length ? `卖点：${row.selling_points.join("、")}` : ""}
            </p>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

function KeyframeCheckpointBody({
  taskId,
  view,
  busy,
  onPick,
  onRegen,
}: {
  taskId: number;
  view: ViralCloneRecipeView;
  busy: boolean;
  onPick: (shotIndex: number, candidateTaskId: number) => void;
  onRegen: (shotIndex: number) => void;
}) {
  const shots = view.keyframes?.shots ?? [];
  if (!shots.length) {
    return <p className="mt-2 text-[11px] text-ink-dim">还没有关键帧，先执行「生成关键帧」。</p>;
  }
  return (
    <div className="mt-2 grid gap-2">
      {shots.map((shot) => (
        <div key={shot.index} className="rounded-[8px] border border-hairline p-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="font-medium text-ink-strong">镜 {shot.index}</span>
              <span className="text-ink-dim">{shot.status || "待生成"}</span>
              {shot.selected_task_id ? (
                <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] text-emerald-700">
                  已选用 #{shot.selected_task_id}
                </span>
              ) : (
                <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">
                  未选用
                </span>
              )}
              {shot.stale ? (
                <span className="rounded-full bg-surface-muted px-1.5 py-0.5 text-[10px] text-ink-dim">
                  已过期
                </span>
              ) : null}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onRegen(shot.index)}
            >
              重做本镜
            </Button>
          </div>
          {shot.candidates.length ? (
            <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-6">
              {shot.candidates.map((candidate) => {
                const selected = candidate.task_id === shot.selected_task_id;
                return (
                  <button
                    key={candidate.task_id}
                    type="button"
                    disabled={busy || selected}
                    onClick={() => onPick(shot.index, candidate.task_id)}
                    className={cn(
                      "group overflow-hidden rounded-[6px] border text-left",
                      selected ? "border-brand ring-1 ring-brand" : "border-hairline hover:border-brand",
                    )}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={candidate.url}
                      alt={`镜头 ${shot.index} 候选 ${candidate.task_id}`}
                      className="aspect-[9/16] w-full object-cover"
                      loading="lazy"
                    />
                    <span
                      className={cn(
                        "block px-1.5 py-0.5 text-[10px]",
                        selected ? "bg-brand text-white" : "bg-surface-muted text-ink-muted",
                      )}
                    >
                      {selected ? "已选用" : `选用 #${candidate.task_id}`}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="mt-1.5 text-[11px] text-ink-dim">本镜还没有候选关键帧。</p>
          )}
        </div>
      ))}
      <p className="text-[10px] text-ink-dim">
        选用或重做会改变关键帧签名，若已确认需要重新确认后才能提交逐镜视频。任务 #{taskId}。
      </p>
    </div>
  );
}

function FinalCheckpointBody({ taskId, view }: { taskId: number; view: ViralCloneRecipeView }) {
  const final = view.final;
  if (!final || !final.video_url) {
    return <p className="mt-2 text-[11px] text-ink-dim">还没有成片，先完成「合成成片」。</p>;
  }
  return (
    <div className="mt-2 grid gap-2 sm:grid-cols-[160px_minmax(0,1fr)]">
      <div className="overflow-hidden rounded-[8px] border border-hairline bg-black/90 p-1">
        <video
          key={`${final.video_url}-${final.assembled_at ?? ""}`}
          src={final.video_url}
          poster={final.cover_url || undefined}
          controls
          playsInline
          preload="metadata"
          className="aspect-[9/16] w-full rounded-[5px] object-contain"
        />
      </div>
      <div className="grid content-start gap-1 text-[11px] text-ink-muted">
        <p>
          成片：{final.width}×{final.height} · {final.duration_sec.toFixed(1)} 秒
          {final.assembled_at
            ? ` · ${new Date(final.assembled_at).toLocaleString("zh-CN")}`
            : ""}
        </p>
        {final.stale ? (
          <p className="text-amber-700">成片已过期：上游关键帧或视频有更新，请重新组装后再确认。</p>
        ) : (
          <p className="text-ink-dim">确认后才会质检并生成交付记录与分镜表；退回可重合成或重做单镜。</p>
        )}
        <a
          href={final.video_url}
          download={`viral-clone-${taskId}-final.mp4`}
          className="w-fit rounded-[6px] border border-hairline px-2 py-1 text-ink-strong hover:border-brand hover:text-brand"
        >
          下载成片
        </a>
        {final.cover_url ? (
          <a
            href={final.cover_url}
            download={`viral-clone-${taskId}-cover.jpg`}
            className="w-fit rounded-[6px] border border-hairline px-2 py-1 text-ink-strong hover:border-brand hover:text-brand"
          >
            下载封面
          </a>
        ) : null}
      </div>
    </div>
  );
}
