"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import {
  errorMessage,
  viralCloneAudio,
  viralCloneAudioAction,
} from "@/lib/api";
import {
  audioStatusLabel,
  type AudioShot,
  type ViralCloneAudioView,
} from "@/lib/viral-clone-audio";
import { cn } from "@/lib/utils";

const STATUS_TONE: Record<string, string> = {
  pending: "bg-surface-muted text-ink-dim",
  succeeded: "bg-emerald-50 text-emerald-700",
  failed: "bg-danger-soft text-danger",
};

function clock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return `${minutes}:${rest.toFixed(1).padStart(4, "0")}`;
}

function shotButtonLabel(shot: AudioShot): string {
  if (shot.stale) return "重新配音";
  if (shot.status === "failed") return "重试配音";
  if (shot.status === "succeeded") return "重做配音";
  return "生成配音";
}

function ShotAudioCard({
  shot,
  busy,
  providerReady,
  onGenerate,
}: {
  shot: AudioShot;
  busy: boolean;
  providerReady: boolean;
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
          <p className="mt-1 text-[11px] leading-5 text-ink-strong">
            口播：{shot.text || "未填写脚本"}
          </p>
          <p className="mt-0.5 line-clamp-2 text-[11px] leading-5 text-ink-dim">
            画面：{shot.visual || "无画面描述"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {shot.stale ? (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] text-amber-700">
              脚本已改
            </span>
          ) : null}
          {shot.overflow ? (
            <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[10px] text-danger">
              超出 5 秒
            </span>
          ) : null}
          <span className={cn("rounded-full px-2 py-0.5 text-[10px]", STATUS_TONE[shot.status])}>
            {audioStatusLabel(shot.status)}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || !providerReady || !shot.text}
            onClick={onGenerate}
          >
            {shotButtonLabel(shot)}
          </Button>
        </div>
      </div>

      {shot.error ? (
        <p className="mt-2 rounded-[8px] bg-danger-soft px-2 py-1.5 text-[11px] text-danger">
          {shot.error}
        </p>
      ) : null}

      <div className="mt-2 grid gap-2">
        {shot.audio_url ? (
          <audio src={shot.audio_url} controls preload="metadata" className="w-full" />
        ) : (
          <div className="rounded-[8px] border border-dashed border-hairline px-3 py-4 text-center text-[11px] text-ink-dim">
            还没有配音。生成后会按脚本合成音频，并自动切分逐句字幕。
          </div>
        )}
        <p className="text-[10px] text-ink-dim">
          {shot.audio_duration_sec > 0
            ? `配音 ${shot.audio_duration_sec.toFixed(2)} 秒 · ${
                shot.duration_source === "audio" ? "按音频实测" : "按字数估算"
              } · ${
                shot.voice ? `音色 ${shot.voice}` : "音色默认"
              } · ${shot.cues.length} 句字幕`
            : "尚未生成配音与字幕"}
        </p>
        {shot.cues.length ? (
          <ol className="max-h-40 space-y-1 overflow-auto rounded-[8px] bg-surface-muted/40 p-2">
            {shot.cues.map((cue) => (
              <li key={cue.index} className="grid grid-cols-[86px_minmax(0,1fr)] gap-2 text-[11px]">
                <span className="font-mono text-[10px] text-ink-dim">
                  {clock(cue.start)}–{clock(cue.end)}
                </span>
                <span className="text-ink-strong">{cue.text}</span>
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    </div>
  );
}

export function ViralCloneAudio({ taskId }: { taskId: number }) {
  const { toast } = useToast();
  const [view, setView] = useState<ViralCloneAudioView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [provider, setProvider] = useState("");
  const [voice, setVoice] = useState("");
  const [bgmId, setBgmId] = useState("");
  const [volume, setVolume] = useState(30);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    viralCloneAudio(taskId)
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
    if (!view) return;
    setProvider((current) => current || view.providers[0]?.provider || "");
    setBgmId((current) => current || (view.bgm ? String(view.bgm.id) : ""));
    setVolume((current) => (view.bgm ? view.bgm.volume : current));
  }, [view]);

  const selectedProvider = useMemo(
    () => (view?.providers ?? []).find((item) => item.provider === provider) ?? null,
    [view, provider],
  );

  useEffect(() => {
    if (!selectedProvider) return;
    const voices = selectedProvider.voices.length
      ? selectedProvider.voices
      : [selectedProvider.voice];
    setVoice((current) => (current && voices.includes(current) ? current : voices[0] ?? ""));
  }, [selectedProvider]);

  const missing = useMemo(
    () =>
      (view?.shots ?? []).filter(
        (shot) => shot.text && (!shot.audio_url || shot.stale || shot.status === "failed"),
      ),
    [view],
  );

  const bgmDirty = useMemo(() => {
    if (!view) return false;
    const currentId = view.bgm ? String(view.bgm.id) : "";
    const currentVolume = view.bgm ? view.bgm.volume : 30;
    return currentId !== bgmId || currentVolume !== volume;
  }, [view, bgmId, volume]);

  async function generateMissing() {
    if (!view || !missing.length || !provider) return;
    if (
      !window.confirm(
        `将为 ${missing.length} 个镜头合成配音，并按实际音频时长生成逐句字幕。是否继续？`,
      )
    ) {
      return;
    }
    setBusy("missing");
    try {
      const data = await viralCloneAudioAction(taskId, {
        action: "generate",
        missing: true,
        provider,
        voice,
      });
      setView(data.view);
      toast({
        tone: data.failed_shots ? "info" : "success",
        title: data.failed_shots ? "部分配音完成" : "配音与字幕已生成",
        description: `成功 ${data.succeeded_shots} 镜、失败 ${data.failed_shots} 镜，共 ${data.cue_count} 句字幕。`,
      });
    } catch (cause) {
      toast({ tone: "error", title: "合成失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  async function generateShot(shot: AudioShot) {
    if (!view || !provider) return;
    if (!window.confirm(`为镜头 ${shot.index} 生成配音与逐句字幕？`)) return;
    setBusy(`generate:${shot.index}`);
    try {
      const data = await viralCloneAudioAction(taskId, {
        action: "generate",
        shot_index: shot.index,
        provider,
        voice,
      });
      setView(data.view);
      const updated = data.view.shots.find((item) => item.index === shot.index);
      if (updated?.status === "failed") {
        toast({
          tone: "error",
          title: `镜头 ${shot.index} 配音失败`,
          description: updated.error || "请重试或更换服务商",
        });
      } else {
        toast({
          tone: "success",
          title: `镜头 ${shot.index} 已配音`,
          description: `${updated?.cues.length ?? 0} 句字幕，其他镜头不受影响。`,
        });
      }
    } catch (cause) {
      toast({ tone: "error", title: "合成失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  async function saveBgm() {
    if (!view) return;
    setBusy("bgm");
    try {
      const data = await viralCloneAudioAction(taskId, {
        action: "set_bgm",
        bgm_id: bgmId ? Number(bgmId) : null,
        volume,
      });
      setView(data.view);
      toast({ tone: "success", title: "BGM 设置已保存" });
    } catch (cause) {
      toast({ tone: "error", title: "保存失败", description: errorMessage(cause) });
    } finally {
      setBusy("");
    }
  }

  function downloadSrt() {
    if (!view?.subtitle_srt) return;
    const blob = new Blob([view.subtitle_srt], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `viral-clone-${taskId}-subtitles.srt`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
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
        <h1 className="mt-2 text-[20px] font-semibold text-ink-strong">配音与字幕</h1>
        <p className="mt-3 rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
          {error || "还不能生成配音。请先保存改写方案并填写逐镜脚本。"}
        </p>
      </section>
    );
  }

  const noProvider = view.providers.length === 0;
  const selectedBgm = view.bgm_options.find((item) => String(item.id) === bgmId) ?? null;
  const bgmPreview = selectedBgm?.url || view.bgm?.url || "";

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
              href={`/console/records/viral-clone/${taskId}/assembly`}
              className="text-brand hover:text-brand-strong"
            >
              成片组装 →
            </Link>
          </div>
          <h1 className="mt-2 text-[20px] font-semibold text-ink-strong">配音与字幕</h1>
          <p className="mt-1 text-[13px] text-ink-muted">
            按逐镜脚本合成 TTS 口播，并按实际音频时长生成逐句字幕；BGM 可从素材库选择并调整音量。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-surface-muted px-3 py-1 text-[11px] text-ink-muted">
            Run #{view.audio_run_id ?? "未创建"}
          </span>
          <span className="rounded-full bg-brand-soft px-3 py-1 text-[11px] text-brand-strong">
            {view.ready_count}/{view.shots.length} 镜配音
          </span>
          <span className="rounded-full bg-surface-muted px-3 py-1 text-[11px] text-ink-muted">
            {view.cue_count} 句字幕 · {view.total_seconds.toFixed(1)} 秒
          </span>
          {view.failed_count ? (
            <span className="rounded-full bg-danger-soft px-3 py-1 text-[11px] text-danger">
              {view.failed_count} 镜失败
            </span>
          ) : null}
          <Button
            type="button"
            variant="brand"
            size="md"
            disabled={!missing.length || Boolean(busy) || noProvider || !provider}
            onClick={() => void generateMissing()}
          >
            {busy === "missing" ? "合成中…" : `生成缺失配音（${missing.length}）`}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="md"
            disabled={!view.subtitle_srt || Boolean(busy)}
            onClick={downloadSrt}
          >
            下载 SRT
          </Button>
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

      <div className="mt-4 grid gap-3 rounded-[12px] border border-hairline bg-surface-muted/30 p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <p className="text-[12px] font-medium text-ink-strong">语音合成</p>
          <p className="mt-1 text-[11px] leading-5 text-ink-dim">
            每个镜头一次 TTS，{view.shot_seconds} 秒时间轴；字幕按实际音频时长按句切分，超出镜头时长会标红提醒。
          </p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <label className="text-[11px] text-ink-muted">
              服务商
              <select
                value={provider}
                onChange={(event) => setProvider(event.target.value)}
                disabled={noProvider || Boolean(busy)}
                className="mt-1 h-8 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink-strong outline-none focus:border-brand"
              >
                {view.providers.length ? (
                  view.providers.map((item) => (
                    <option key={item.id} value={item.provider}>
                      {item.name}（{item.model}）
                    </option>
                  ))
                ) : (
                  <option value="">后台未启用语音合成服务商</option>
                )}
              </select>
            </label>
            <label className="text-[11px] text-ink-muted">
              音色
              <select
                value={voice}
                onChange={(event) => setVoice(event.target.value)}
                disabled={!selectedProvider || Boolean(busy)}
                className="mt-1 h-8 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink-strong outline-none focus:border-brand"
              >
                {(selectedProvider?.voices.length
                  ? selectedProvider.voices
                  : [selectedProvider?.voice ?? ""]
                ).map((item) => (
                  <option key={item} value={item}>
                    {item || "默认音色"}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {noProvider ? (
            <p className="mt-2 rounded-[8px] border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800">
              后台还没有启用的语音合成服务商，配置后才能合成配音。
            </p>
          ) : null}
        </div>
        <div>
          <p className="text-[12px] font-medium text-ink-strong">背景音乐</p>
          <p className="mt-1 text-[11px] leading-5 text-ink-dim">
            从后台公共素材库的音频中选择；更换曲目或音量后保存即可替换，不影响已生成的配音。
          </p>
          <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_120px_auto] sm:items-end">
            <label className="text-[11px] text-ink-muted">
              曲目
              <select
                value={bgmId}
                onChange={(event) => setBgmId(event.target.value)}
                disabled={Boolean(busy)}
                className="mt-1 h-8 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink-strong outline-none focus:border-brand"
              >
                <option value="">无 BGM</option>
                {view.bgm_options.map((track) => (
                  <option key={track.id} value={String(track.id)}>
                    {track.title}（{track.category}）
                  </option>
                ))}
              </select>
            </label>
            <label className="text-[11px] text-ink-muted">
              音量 {volume}
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={volume}
                onChange={(event) => setVolume(Number(event.target.value))}
                disabled={Boolean(busy)}
                className="mt-3 w-full accent-[var(--brand)]"
              />
            </label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!bgmDirty || Boolean(busy)}
              onClick={() => void saveBgm()}
            >
              {busy === "bgm" ? "保存中…" : "保存 BGM"}
            </Button>
          </div>
          {bgmPreview ? (
            <audio src={bgmPreview} controls preload="none" className="mt-2 w-full" />
          ) : (
            <p className="mt-2 text-[11px] text-ink-dim">
              {view.bgm_options.length ? "当前未选择 BGM。" : "素材库还没有音频素材，请在后台上传公共音频。"}
            </p>
          )}
        </div>
      </div>

      <div className="mt-3 grid gap-3 xl:grid-cols-2">
        {view.shots.map((shot) => (
          <ShotAudioCard
            key={shot.index}
            shot={shot}
            busy={Boolean(busy)}
            providerReady={!noProvider && Boolean(provider)}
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
