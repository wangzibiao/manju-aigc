"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import {
  DEFAULT_VERTICAL_ASPECT_RATIO,
  VIDEO_ASPECT_RATIOS,
} from "@/lib/aspect-ratios";
import {
  assetUrl,
  createGeneration,
  downloadGenerationAsset,
  errorMessage,
  generationProviders,
  reverseUpload,
  reverseUrl,
  waitForGenerationResult,
  waitForReverseResult,
  type GenerationAsset,
  type GenerationProvider,
  type ReverseTask,
} from "@/lib/api";
import { cn } from "@/lib/utils";
import { useAuth, useSite } from "./providers";

type StepProps = {
  index: number;
  title: string;
  desc?: string;
  children: ReactNode;
};

function Step({ index, title, desc, children }: StepProps) {
  return (
    <section className="rounded-[12px] border border-hairline bg-surface p-4">
      <div className="flex items-start gap-3">
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-soft text-[12px] font-semibold text-brand-strong">
          {index}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-ink-strong">{title}</p>
          {desc ? <p className="mt-1 text-[11px] leading-5 text-ink-dim">{desc}</p> : null}
          <div className="mt-3">{children}</div>
        </div>
      </div>
    </section>
  );
}

export function ViralVideoTool() {
  const { costOf } = useSite();
  const { requireLogin, refreshUser, user } = useAuth();
  const { toast } = useToast();

  const reverseCost = costOf("video_script_reverse", 20);
  const rewriteCost = costOf("rewrite", 6);
  const generateCost = costOf("video_generate", 60);

  const [sourceMode, setSourceMode] = useState<"url" | "upload">("url");
  const [source, setSource] = useState("");
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [referenceFile, setReferenceFile] = useState<File | null>(null);
  const referenceInputRef = useRef<HTMLInputElement>(null);

  const [task, setTask] = useState<ReverseTask | null>(null);
  const [prompt, setPrompt] = useState("");

  const [reverseBusy, setReverseBusy] = useState(false);
  const [rewriteBusy, setRewriteBusy] = useState(false);
  const [generateBusy, setGenerateBusy] = useState(false);
  const [error, setError] = useState("");

  const [providers, setProviders] = useState<GenerationProvider[]>([]);
  const [provider, setProvider] = useState("");
  const [aspect, setAspect] = useState<string>(DEFAULT_VERTICAL_ASPECT_RATIO);
  const [duration, setDuration] = useState(10);
  const [resolution, setResolution] = useState("720p");

  const [assets, setAssets] = useState<GenerationAsset[]>([]);
  const [generationId, setGenerationId] = useState<number | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, []);

  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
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
  }, [userId]);

  const referencePreview = useMemo(
    () => (referenceFile ? URL.createObjectURL(referenceFile) : ""),
    [referenceFile],
  );
  useEffect(() => {
    return () => {
      if (referencePreview) URL.revokeObjectURL(referencePreview);
    };
  }, [referencePreview]);

  function resetOutput() {
    setAssets([]);
    setGenerationId(null);
  }

  async function reverse() {
    if (!requireLogin(() => void reverse())) return;
    if (sourceMode === "upload" && !videoFile) {
      setError("请先上传视频文件");
      return;
    }
    if (sourceMode === "url" && !source.trim()) {
      setError("请先粘贴视频链接或输入视频文案");
      return;
    }

    setReverseBusy(true);
    setError("");
    setTask(null);
    setPrompt("");
    resetOutput();

    try {
      const submitted =
        sourceMode === "upload" && videoFile
          ? await reverseUpload({
              file: videoFile,
              operation: "video_script_reverse",
              mediaType: "video",
              content: source,
              extractAudio: true,
            })
          : await reverseUrl({
              operation: "video_script_reverse",
              mediaType: "video",
              url: /^https?:\/\//i.test(source.trim()) ? source.trim() : "",
              content: /^https?:\/\//i.test(source.trim()) ? "" : source.trim(),
              extractAudio: true,
            });

      const result = await waitForReverseResult(submitted.task_id);
      setTask(result);
      setPrompt(result.prompt ?? "");
      void refreshUser();
      toast({ tone: "success", title: "反推完成", description: "可直接微调提示词或先做 AI 优化。" });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setReverseBusy(false);
    }
  }

  async function optimize() {
    if (!requireLogin(() => void optimize())) return;
    if (!prompt.trim()) {
      setError("请先完成视频反推或手动填写提示词");
      return;
    }
    setRewriteBusy(true);
    setError("");
    try {
      const result = await reverseUrl({
        operation: "rewrite",
        mediaType: "text",
        content: prompt.trim(),
      });
      if (result.prompt) setPrompt(result.prompt);
      void refreshUser();
      toast({ tone: "success", title: "优化完成", description: "已输出多版可用提示词。" });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRewriteBusy(false);
    }
  }

  async function generate() {
    if (!requireLogin(() => void generate())) return;
    if (!prompt.trim()) {
      setError("请先填写用于生成视频的提示词");
      return;
    }
    if (!providers.length) {
      setError("后台尚未启用视频生成服务商，请先在后台配置");
      return;
    }

    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setGenerateBusy(true);
    setError("");
    resetOutput();

    try {
      const record = await createGeneration({
        type: "video",
        prompt: prompt.trim(),
        aspectRatio: aspect,
        duration,
        resolution,
        provider,
        file: referenceFile,
      });
      setGenerationId(record.id);
      void refreshUser();

      if (record.state === "succeeded" && record.assets?.length) {
        setAssets(record.assets);
      } else if (record.state === "failed") {
        throw new Error(record.message || "视频生成失败");
      } else {
        const status = await waitForGenerationResult("video", record.provider_task_id, {
          signal: controller.signal,
          timeoutMs: 30 * 60 * 1000,
        });
        if (controller.signal.aborted) return;
        setAssets(status.assets ?? []);
      }
      void refreshUser();
      toast({ tone: "success", title: "生成完成", description: "视频结果可预览或下载。" });
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setError(errorMessage(cause));
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setGenerateBusy(false);
      }
    }
  }

  return (
    <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
      <section className="rounded-[14px] border border-hairline bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <Link href="/console/" className="text-[12px] text-brand transition hover:text-brand-strong">
              ‹ 返回工作台
            </Link>
            <h1 className="mt-2 text-[20px] font-semibold text-ink-strong">爆款视频复刻</h1>
            <p className="mt-1 text-[13px] text-ink-muted">
              上传视频或粘贴链接，反推剧本提示词，AI 优化后用参考图重新生成同款视频
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/console/records"
              className="rounded-[8px] border border-hairline px-3 py-1.5 text-[12px] text-ink-muted transition hover:text-brand"
            >
              解析记录
            </Link>
            <span className="rounded-full bg-brand-soft px-3 py-1.5 text-[12px] font-medium text-brand-strong">
              反推 {reverseCost} 点 · 生成 {generateCost} 点
            </span>
          </div>
        </div>

        <div className="mt-5 space-y-4">
          <Step index={1} title="上传爆款视频" desc="支持视频链接或本地视频，用于反推镜头与脚本">
            <div className="flex gap-2">
              {[
                { value: "url" as const, label: "视频链接" },
                { value: "upload" as const, label: "上传视频" },
              ].map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setSourceMode(item.value)}
                  aria-pressed={sourceMode === item.value}
                  className={cn(
                    "rounded-full border px-3.5 py-1.5 text-[12px] transition",
                    sourceMode === item.value
                      ? "border-brand bg-brand-soft font-medium text-brand-strong"
                      : "border-hairline bg-surface text-ink-muted hover:border-brand/40",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {sourceMode === "url" ? (
              <textarea
                rows={3}
                value={source}
                onChange={(event) => setSource(event.target.value)}
                placeholder="粘贴抖音/快手/小红书等视频链接，或直接输入视频文案"
                className="mt-3 w-full resize-none rounded-[10px] border border-hairline bg-surface-muted px-3.5 py-3 text-[13px] leading-6 text-ink-strong outline-none placeholder:text-ink-dim focus:border-brand"
              />
            ) : (
              <div className="mt-3 rounded-[10px] border border-dashed border-hairline bg-surface-muted p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[12px] text-ink-muted">
                    {videoFile ? `已选择：${videoFile.name}` : "选择本地视频，最大 100MB"}
                  </p>
                  <label className="cursor-pointer rounded-[8px] border border-hairline bg-surface px-3 py-1.5 text-[12px] text-ink transition hover:text-brand">
                    选择视频
                    <input
                      type="file"
                      accept="video/*"
                      onChange={(event) => setVideoFile(event.target.files?.[0] ?? null)}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            )}

            <Button
              type="button"
              variant="brand"
              size="md"
              className="mt-3 w-full"
              disabled={reverseBusy}
              onClick={() => void reverse()}
            >
              {reverseBusy ? "正在反推…" : `反推视频提示词（消耗 ${reverseCost} 点）`}
            </Button>
          </Step>

          <Step index={2} title="确认并优化提示词" desc="可手动修改，也可以让 AI 扩写成更适合视频模型的提示词">
            <textarea
              rows={8}
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="反推完成后会填充镜头语言、节奏、画风与分镜提示词"
              className="w-full resize-none rounded-[10px] border border-hairline bg-surface-muted px-3.5 py-3 text-[13px] leading-6 text-ink-strong outline-none placeholder:text-ink-dim focus:border-brand"
            />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="md"
                disabled={rewriteBusy || !prompt.trim()}
                onClick={() => void optimize()}
              >
                {rewriteBusy ? "优化中…" : `AI 优化提示词（${rewriteCost} 点）`}
              </Button>
              {task ? (
                <span className="text-[11px] text-ink-dim">
                  已反推：{task.operation} · 任务 #{task.id}
                </span>
              ) : null}
            </div>
          </Step>

          <Step index={3} title="参考图与生成设置" desc="参考图用于固定人物、产品与画面风格，可不上传">
            <div className="flex flex-wrap items-center gap-3">
              <div className="h-20 w-20 overflow-hidden rounded-[8px] border border-dashed border-hairline bg-surface-muted">
                {referencePreview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={referencePreview} alt="参考图" className="h-full w-full object-cover" />
                ) : (
                  <div className="grid h-full place-items-center px-2 text-center text-[10px] text-ink-dim">
                    未选择
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => referenceInputRef.current?.click()}
                >
                  {referenceFile ? "更换参考图" : "上传参考图"}
                </Button>
                {referenceFile ? (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setReferenceFile(null)}>
                    移除
                  </Button>
                ) : null}
              </div>
              <input
                ref={referenceInputRef}
                type="file"
                accept="image/*"
                onChange={(event) => setReferenceFile(event.target.files?.[0] ?? null)}
                className="hidden"
              />
            </div>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="text-[12px] text-ink-muted">
                视频服务商
                <select
                  value={provider}
                  onChange={(event) => setProvider(event.target.value)}
                  className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
                >
                  {providers.length ? (
                    providers.map((item) => (
                      <option key={item.id} value={item.provider}>
                        {item.name}
                      </option>
                    ))
                  ) : (
                    <option value="">未配置视频服务商</option>
                  )}
                </select>
              </label>
              <label className="text-[12px] text-ink-muted">
                画面比例
                <select
                  value={aspect}
                  onChange={(event) => setAspect(event.target.value)}
                  className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
                >
                  {VIDEO_ASPECT_RATIOS.map((item) => (
                    <option key={item}>{item}</option>
                  ))}
                </select>
              </label>
              <label className="text-[12px] text-ink-muted">
                时长
                <select
                  value={duration}
                  onChange={(event) => setDuration(Number(event.target.value))}
                  className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
                >
                  {[5, 10, 15, 20, 30].map((item) => (
                    <option key={item} value={item}>
                      {item} 秒
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-[12px] text-ink-muted">
                清晰度
                <select
                  value={resolution}
                  onChange={(event) => setResolution(event.target.value)}
                  className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
                >
                  {["480p", "720p", "1080p"].map((item) => (
                    <option key={item}>{item}</option>
                  ))}
                </select>
              </label>
            </div>

            <Button
              type="button"
              variant="brand"
              size="lg"
              className="mt-4 w-full"
              disabled={generateBusy}
              onClick={() => void generate()}
            >
              {generateBusy ? "生成中…" : `生成同款视频（消耗 ${generateCost} 点）`}
            </Button>
            {user ? (
              <p className="mt-2 text-[11px] text-ink-dim">剩余点数：{user.points}</p>
            ) : null}
          </Step>
        </div>
      </section>

      <aside className="xl:sticky xl:top-20">
        <div className="rounded-[14px] border border-hairline bg-surface p-5">
          <div className="flex items-center justify-between">
            <p className="text-[13px] font-semibold text-ink-strong">生成结果</p>
            <span className="text-[11px] text-ink-dim">{generateCost} 点</span>
          </div>
          <div className="mt-4">
            {generateBusy ? (
              <div className="rounded-[10px] border border-dashed border-hairline bg-surface-muted px-4 py-12 text-center">
                <span className="mx-auto block h-9 w-9 animate-spin rounded-full border-2 border-brand/20 border-t-brand" />
                <p className="mt-3 text-[12px] text-ink-muted">已提交生成，视频通常在 1-5 分钟完成</p>
              </div>
            ) : error ? (
              <div className="rounded-[10px] border border-danger/30 bg-danger-soft/50 px-4 py-4">
                <p className="text-[12px] leading-5 text-danger">{error}</p>
              </div>
            ) : assets.length ? (
              <div className="space-y-3">
                {assets.map((asset, index) => (
                  <div key={`${asset.url}-${index}`} className="overflow-hidden rounded-[10px] border border-hairline">
                    <video src={assetUrl(asset.url)} controls className="w-full bg-black" />
                    <div className="flex items-center justify-between border-t border-hairline px-3 py-2">
                      <a
                        href={assetUrl(asset.url)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[12px] text-brand"
                      >
                        打开视频
                      </a>
                      {generationId ? (
                        <button
                          type="button"
                          onClick={() => void downloadGenerationAsset(generationId, index)}
                          className="text-[12px] text-ink-muted transition hover:text-brand"
                        >
                          下载
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
                <Link href="/console/records/generation" className="inline-block text-[12px] text-brand">
                  前往生成记录 ›
                </Link>
              </div>
            ) : (
              <div className="rounded-[10px] border border-dashed border-hairline bg-surface-muted px-4 py-12 text-center text-[12px] leading-5 text-ink-dim">
                生成后的视频会展示在这里，反推提示词会填充到左侧第二步。
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
