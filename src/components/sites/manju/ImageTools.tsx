"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import {
  analyzeProduct,
  assetUrl,
  buildEcomPlan,
  composeGeneration,
  createGeneration,
  downloadGenerationAsset,
  errorMessage,
  generationProviders,
  reverseUrl,
  waitForGenerationResult,
  type EcomPlan,
  type EcomPlanItem,
  type GenerationAsset,
  type GenerationProvider,
  type ReverseSubmitResult,
} from "@/lib/api";
import {
  DEFAULT_IMAGE_ASPECT_RATIO,
  IMAGE_ASPECT_RATIOS,
} from "@/lib/aspect-ratios";
import {
  ecommercePlatformGroups,
  type EcommercePlatformId,
  type EcomScope,
  type EcomTextMode,
} from "@/lib/ecommerce-visual";
import { cn } from "@/lib/utils";
import { ResultView } from "./ResultView";
import { useAuth, useSite } from "./providers";

const POSE_OPTIONS = [
  { value: "keep", label: "保持原图姿势" },
  { value: "standing", label: "自然站姿" },
  { value: "fashion", label: "时尚全身站姿" },
  { value: "side", label: "侧身 45 度" },
  { value: "walking", label: "行走抓拍" },
  { value: "sitting", label: "优雅坐姿" },
];

const ANGLE_OPTIONS = [
  { value: "keep", label: "保持原图角度" },
  { value: "front", label: "正面" },
  { value: "side", label: "侧面 45 度" },
  { value: "back", label: "背面" },
  { value: "top", label: "轻微俯拍" },
  { value: "low", label: "轻微仰拍" },
];

const GALLERY_PLATFORMS = [
  { value: "douyin", label: "抖音图文" },
  { value: "kuaishou", label: "快手好物" },
  { value: "taobao", label: "淘宝逛逛" },
  { value: "shipinhao", label: "视频号图文" },
  { value: "xiaohongshu", label: "小红书种草" },
  { value: "moments", label: "朋友圈带货" },
];

type UploadTileProps = {
  title: string;
  hint: string;
  required?: boolean;
  file: File | null;
  onPick: (file: File | null) => void;
};

function UploadTile({ title, hint, required, file, onPick }: UploadTileProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : ""), [file]);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  return (
    <div className="rounded-[10px] border border-dashed border-hairline bg-surface-muted p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] font-medium text-ink">
          {title}
          {required ? <span className="ml-1 text-danger">*</span> : null}
        </p>
        <div className="flex gap-1.5">
          <Button type="button" variant="outline" size="sm" onClick={() => inputRef.current?.click()}>
            {file ? "更换" : "选择图片"}
          </Button>
          {file ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                onPick(null);
                if (inputRef.current) inputRef.current.value = "";
              }}
            >
              移除
            </Button>
          ) : null}
        </div>
      </div>
      <div className="mt-2 overflow-hidden rounded-[8px] border border-hairline bg-surface">
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt={title} className="h-36 w-full object-contain" />
        ) : (
          <div className="grid h-36 place-items-center px-3 text-center text-[11px] leading-5 text-ink-dim">
            {hint}
          </div>
        )}
      </div>
      {file ? <p className="mt-1.5 truncate text-[11px] text-ink-muted">{file.name}</p> : null}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        onChange={(event) => onPick(event.target.files?.[0] ?? null)}
        className="hidden"
      />
    </div>
  );
}

function useImageProviders() {
  const { user } = useAuth();
  const [providers, setProviders] = useState<GenerationProvider[]>([]);
  const [provider, setProvider] = useState("");

  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    generationProviders("image")
      .then((list) => {
        if (!active) return;
        setProviders(list);
        setProvider((current) => current || list[0]?.provider || "");
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [user?.id]);

  return { providers, provider, setProvider };
}

type ResultPanelProps = {
  busy: boolean;
  error: string;
  assets: GenerationAsset[];
  generationId: number | null;
  emptyHint: string;
  onRetry: () => void;
  onCancel: () => void;
};

function ResultPanel({
  busy,
  error,
  assets,
  generationId,
  emptyHint,
  onRetry,
  onCancel,
}: ResultPanelProps) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

  if (busy) {
    return (
      <div className="rounded-[10px] border border-dashed border-hairline bg-surface-muted px-4 py-12 text-center">
        <span className="mx-auto block h-9 w-9 animate-spin rounded-full border-2 border-brand/20 border-t-brand" />
        <p className="mt-3 text-[12px] text-ink-muted">任务已提交，正在生成…</p>
        <p className="mt-1 text-[11px] text-ink-dim">已用时 {elapsed} 秒，图片任务通常需要 20-90 秒</p>
        <Button type="button" variant="outline" size="sm" className="mt-4" onClick={onCancel}>
          取消等待
        </Button>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-[10px] border border-danger/30 bg-danger-soft/50 px-4 py-4">
        <p className="text-[12px] leading-5 text-danger">{error}</p>
        <Button type="button" variant="outline" size="sm" className="mt-3" onClick={onRetry}>
          重试
        </Button>
      </div>
    );
  }

  if (assets.length) {
    return (
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          {assets.map((asset, index) => (
            <div key={`${asset.url}-${index}`} className="overflow-hidden rounded-[10px] border border-hairline">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={assetUrl(asset.url)}
                alt={`生成结果 ${index + 1}`}
                className="h-52 w-full bg-surface-muted object-contain"
              />
              <div className="flex items-center justify-between border-t border-hairline px-3 py-2">
                <a href={assetUrl(asset.url)} target="_blank" rel="noreferrer" className="text-[12px] text-brand">
                  打开原图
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
        </div>
        <Link href="/console/records/generation" className="inline-block text-[12px] text-brand">
          前往生成记录 ›
        </Link>
      </div>
    );
  }

  return (
    <div className="rounded-[10px] border border-dashed border-hairline bg-surface-muted px-4 py-12 text-center text-[12px] leading-5 text-ink-dim">
      {emptyHint}
    </div>
  );
}

function ToolHeaderBlock({
  title,
  desc,
  cost,
}: {
  title: string;
  desc: string;
  cost: number;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <Link href="/console/" className="text-[12px] text-brand transition hover:text-brand-strong">
          ‹ 返回工作台
        </Link>
        <h1 className="mt-2 text-[20px] font-semibold text-ink-strong">{title}</h1>
        <p className="mt-1 text-[13px] text-ink-muted">{desc}</p>
      </div>
      <div className="flex items-center gap-2">
        <Link
          href="/console/records/generation"
          className="rounded-[8px] border border-hairline px-3 py-1.5 text-[12px] text-ink-muted transition hover:text-brand"
        >
          历史记录
        </Link>
        <span className="rounded-full bg-brand-soft px-3 py-1.5 text-[12px] font-medium text-brand-strong">
          {cost} 点 / 次
        </span>
      </div>
    </div>
  );
}

function ProviderField({
  providers,
  provider,
  onChange,
}: {
  providers: GenerationProvider[];
  provider: string;
  onChange: (value: string) => void;
}) {
  if (providers.length <= 1) return null;
  return (
    <label className="block text-[12px] text-ink-muted">
      图片服务商
      <select
        value={provider}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
      >
        {providers.map((item) => (
          <option key={item.id} value={item.provider}>
            {item.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ImageComposeTool({ mode }: { mode: "image_swap" | "item_replace" }) {
  const isSwap = mode === "image_swap";
  const title = isSwap ? "AI一键换装" : "AI物品替换";
  const desc = isSwap
    ? "上传衣物图和真人参考图，把参考图里的同类服饰换成衣物图，可同时改站姿与拍摄角度"
    : "上传物品图和参考图，识别两张图的信息，把参考图里的同类物品替换成物品图";

  const { costOf } = useSite();
  const { requireLogin, refreshUser, user } = useAuth();
  const { toast } = useToast();
  const { providers, provider, setProvider } = useImageProviders();

  const [item, setItem] = useState<File | null>(null);
  const [reference, setReference] = useState<File | null>(null);
  const [pose, setPose] = useState("keep");
  const [angle, setAngle] = useState("keep");
  const [prompt, setPrompt] = useState("");
  const [aspect, setAspect] = useState<string>(DEFAULT_IMAGE_ASPECT_RATIO);
  const [resolution, setResolution] = useState("4k");
  const cost = costOf(mode, 10, resolution);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [assets, setAssets] = useState<GenerationAsset[]>([]);
  const [generationId, setGenerationId] = useState<number | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, []);

  async function run() {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(true);
    setError("");
    setAssets([]);
    setGenerationId(null);

    try {
      const record = await composeGeneration({
        mode,
        item,
        reference,
        prompt,
        pose: isSwap ? pose : "",
        angle: isSwap ? angle : "",
        aspectRatio: aspect,
        resolution,
        provider,
      });
      setGenerationId(record.id);
      void refreshUser();

      if (record.state === "succeeded" && record.assets?.length) {
        setAssets(record.assets);
      } else if (record.state === "failed") {
        throw new Error(record.message || "生成失败");
      } else {
        const status = await waitForGenerationResult("image", record.provider_task_id, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setAssets(status.assets ?? []);
      }
      void refreshUser();
      toast({ tone: "success", title: "生成完成", description: "结果可预览或下载。" });
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setError(errorMessage(cause));
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setBusy(false);
      }
    }
  }

  function submit() {
    if (busy) return;
    if (!item || !reference) {
      setError(isSwap ? "请上传衣物图和真人参考图" : "请上传物品图和参考图");
      return;
    }
    if (!requireLogin(() => void run())) return;
    void run();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submit();
  }

  function cancel() {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setBusy(false);
    setError("已取消等待，任务可能仍在后台处理，可稍后在生成记录中查看。");
  }

  const resultPanel = (
    <ResultPanel
      busy={busy}
      error={error}
      assets={assets}
      generationId={generationId}
      emptyHint={isSwap ? "换装结果会展示在这里，也可在生成记录中查看。" : "替换结果会展示在这里，也可在生成记录中查看。"}
      onRetry={submit}
      onCancel={cancel}
    />
  );

  return (
    <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
      <section className="rounded-[14px] border border-hairline bg-surface p-5 sm:p-6">
        <ToolHeaderBlock title={title} desc={desc} cost={cost} />

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <UploadTile
              title={isSwap ? "衣物图" : "物品图"}
              hint={isSwap ? "上传连衣裙、外套等衣物图" : "上传要被替换过去的物品图"}
              required
              file={item}
              onPick={setItem}
            />
            <UploadTile
              title="参考图"
              hint={isSwap ? "上传穿着运动服的真人参考图" : "上传包含同类物品的参考图"}
              required
              file={reference}
              onPick={setReference}
            />
          </div>

          {isSwap ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-[12px] text-ink-muted">
                姿势裂变
                <select
                  value={pose}
                  onChange={(event) => setPose(event.target.value)}
                  className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
                >
                  {POSE_OPTIONS.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-[12px] text-ink-muted">
                拍摄角度
                <select
                  value={angle}
                  onChange={(event) => setAngle(event.target.value)}
                  className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
                >
                  {ANGLE_OPTIONS.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}

          <label className="block text-[12px] font-medium text-ink">
            补充要求（可选）
            <textarea
              rows={3}
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder={
                isSwap
                  ? "例如：保留参考图背景，服装换成米色风衣，鞋子不变"
                  : "例如：只替换沙发，保留客厅布局与光线"
              }
              className="mt-2 w-full resize-none rounded-[10px] border border-hairline bg-surface-muted px-3.5 py-3 text-[13px] leading-6 text-ink-strong outline-none placeholder:text-ink-dim focus:border-brand"
            />
          </label>

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-[12px] text-ink-muted">
              画面比例
              <select
                value={aspect}
                onChange={(event) => setAspect(event.target.value)}
                className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
              >
                {IMAGE_ASPECT_RATIOS.map((item) => (
                  <option key={item}>{item}</option>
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
                {["1k", "2k", "4k"].map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </label>
            <ProviderField providers={providers} provider={provider} onChange={setProvider} />
          </div>

          <Button type="submit" variant="brand" size="lg" className="w-full" disabled={busy}>
            {busy ? (
              <>
                <span className="mr-1.5 h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                生成中…
              </>
            ) : (
              `开始生成（消耗 ${cost} 点）`
            )}
          </Button>
          <div className={cn("text-[11px] text-ink-dim", busy && "hidden")}>
            {user ? `剩余点数：${user.points}` : "未登录时会先弹出登录"}
          </div>
        </form>

        <div className="mt-4 xl:hidden">{resultPanel}</div>
      </section>

      <aside className="hidden xl:block xl:sticky xl:top-20">
        <div className="rounded-[14px] border border-hairline bg-surface p-5">
          <div className="flex items-center justify-between">
            <p className="text-[13px] font-semibold text-ink-strong">结果</p>
            <span className="text-[11px] text-ink-dim">{cost} 点</span>
          </div>
          <div className="mt-4">{resultPanel}</div>
        </div>
      </aside>
    </div>
  );
}

function MultiUpload({ files, onChange }: { files: File[]; onChange: (files: File[]) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const previews = useMemo(
    () => files.map((file) => ({ file, url: URL.createObjectURL(file) })),
    [files],
  );

  useEffect(() => {
    return () => {
      previews.forEach((item) => URL.revokeObjectURL(item.url));
    };
  }, [previews]);

  return (
    <div className="rounded-[10px] border border-dashed border-hairline bg-surface-muted p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] font-medium text-ink">
          商品图<span className="ml-1 text-danger">*</span>
        </p>
        <Button type="button" variant="outline" size="sm" onClick={() => inputRef.current?.click()}>
          {files.length ? "继续添加" : "选择图片"}
        </Button>
      </div>
      <p className="mt-1 text-[11px] text-ink-dim">最多 5 张，建议上传 1-3 张不同角度的商品图</p>
      {previews.length ? (
        <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-5">
          {previews.map((item, index) => (
            <div key={`${item.file.name}-${index}`} className="relative overflow-hidden rounded-[8px] border border-hairline bg-surface">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={item.url} alt={`商品图 ${index + 1}`} className="h-20 w-full object-cover" />
              <button
                type="button"
                aria-label="移除图片"
                onClick={() => onChange(files.filter((_, i) => i !== index))}
                className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-black/50 text-[10px] text-white"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      ) : null}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={(event) => {
          const picked = Array.from(event.target.files ?? []);
          onChange([...files, ...picked].slice(0, 5));
          if (inputRef.current) inputRef.current.value = "";
        }}
        className="hidden"
      />
    </div>
  );
}

type CardRun = {
  status: "running" | "succeeded" | "failed";
  assets: GenerationAsset[];
  generationId: number | null;
  error?: string;
};

const ROLE_TONES: Record<string, string> = {
  KV1: "bg-brand-soft text-brand-strong",
  KV2: "bg-brand-soft text-brand-strong",
  KV3: "bg-info-soft text-info",
  KV4: "bg-info-soft text-info",
  KV5: "bg-surface-muted text-ink-muted",
  M1: "bg-brand-soft text-brand-strong",
  M2: "bg-brand-soft text-brand-strong",
  M3: "bg-info-soft text-info",
  M4: "bg-info-soft text-info",
  M5: "bg-surface-muted text-ink-muted",
};

function PlanCard({
  card,
  selected,
  run,
  busy,
  onToggle,
  onUpdate,
  onRetry,
}: {
  card: EcomPlanItem;
  selected: boolean;
  run?: CardRun;
  busy: boolean;
  onToggle: () => void;
  onUpdate: (patch: Partial<EcomPlanItem>) => void;
  onRetry: () => void;
}) {
  const tone = ROLE_TONES[card.role] ?? "bg-surface-muted text-ink-muted";
  return (
    <div
      className={cn(
        "rounded-[12px] border bg-surface p-4 transition",
        selected ? "border-brand/40" : "border-hairline opacity-80",
      )}
    >
      <div className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggle}
          className="mt-1 h-4 w-4 shrink-0"
          aria-label={`选择 ${card.title}`}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", tone)}>
              {card.role}
            </span>
            <p className="text-[13px] font-semibold text-ink-strong">{card.title}</p>
            <span className="text-[11px] text-ink-dim">{card.aspectRatio}</span>
            {run?.status === "running" ? (
              <span className="text-[11px] text-brand">生成中…</span>
            ) : run?.status === "succeeded" ? (
              <span className="text-[11px] text-success">已完成</span>
            ) : run?.status === "failed" ? (
              <span className="text-[11px] text-danger">生成失败</span>
            ) : null}
          </div>
          <p className="mt-1.5 text-[12px] leading-5 text-ink-muted">{card.task}</p>

          <div className="mt-2 rounded-[8px] bg-surface-muted px-3 py-2">
            <p className="text-[12px] font-medium text-ink-strong">{card.copy.headline}</p>
            {card.copy.subs.length ? (
              <p className="mt-0.5 text-[11px] leading-5 text-ink-muted">{card.copy.subs.join(" · ")}</p>
            ) : null}
            {card.copy.note ? (
              <p className="mt-1 text-[11px] leading-5 text-ink-dim">{card.copy.note}</p>
            ) : null}
          </div>

          {card.evidence ? (
            <p className="mt-2 text-[11px] leading-5 text-ink-dim">证据：{card.evidence}</p>
          ) : null}
          {card.warnings.length ? (
            <p className="mt-1 text-[11px] leading-5 text-warning">
              {card.warnings.join("；")}
            </p>
          ) : null}

          <details className="mt-2 rounded-[8px] border border-hairline px-3 py-2">
            <summary className="cursor-pointer text-[11px] text-ink-muted">编辑生图提示词</summary>
            <label className="mt-2 block text-[11px] text-ink-dim">
              正向提示词
              <textarea
                rows={7}
                value={card.prompt}
                onChange={(event) => onUpdate({ prompt: event.target.value })}
                className="mt-1 w-full resize-y rounded-[8px] border border-hairline bg-surface px-2.5 py-2 text-[11px] leading-5 text-ink-strong outline-none focus:border-brand"
              />
            </label>
            <label className="mt-2 block text-[11px] text-ink-dim">
              负向提示词
              <textarea
                rows={2}
                value={card.negativePrompt}
                onChange={(event) => onUpdate({ negativePrompt: event.target.value })}
                className="mt-1 w-full resize-y rounded-[8px] border border-hairline bg-surface px-2.5 py-2 text-[11px] leading-5 text-ink-strong outline-none focus:border-brand"
              />
            </label>
          </details>

          {run?.error ? (
            <div className="mt-2 flex items-center gap-2">
              <p className="text-[11px] leading-5 text-danger">{run.error}</p>
              <Button type="button" variant="outline" size="sm" onClick={onRetry} disabled={busy}>
                重试
              </Button>
            </div>
          ) : null}

          {run?.assets.length ? (
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {run.assets.map((asset, index) => (
                <div key={`${asset.url}-${index}`} className="overflow-hidden rounded-[8px] border border-hairline">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={assetUrl(asset.url)}
                    alt={`${card.title} 结果 ${index + 1}`}
                    className="h-40 w-full bg-surface-muted object-contain"
                  />
                  <div className="flex items-center justify-between border-t border-hairline px-2.5 py-1.5">
                    <a
                      href={assetUrl(asset.url)}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-brand"
                    >
                      打开原图
                    </a>
                    {run.generationId ? (
                      <button
                        type="button"
                        onClick={() => void downloadGenerationAsset(run.generationId!, index)}
                        className="text-[11px] text-ink-muted transition hover:text-brand"
                      >
                        下载
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function EcomPlanTool() {
  const { costOf } = useSite();
  const { requireLogin, refreshUser } = useAuth();
  const { toast } = useToast();
  const { providers, provider, setProvider } = useImageProviders();
  const planCost = costOf("ecom_plan", 12);
  const imageCost = costOf("ecom_gallery", 12);
  const analysisCost = costOf("product_analysis", 10);

  const groups = useMemo(() => ecommercePlatformGroups(), []);
  const platforms = useMemo(() => groups.flatMap((group) => group.platforms), [groups]);

  const [platform, setPlatform] = useState<EcommercePlatformId>("douyin_shop");
  const [scope, setScope] = useState<EcomScope>("main");
  const [textMode, setTextMode] = useState<EcomTextMode>("blank");
  const [productName, setProductName] = useState("");
  const [audience, setAudience] = useState("");
  const [sellingPoints, setSellingPoints] = useState("");
  const [styleNote, setStyleNote] = useState("");
  const [requirement, setRequirement] = useState("");
  const [resolution, setResolution] = useState("2k");
  const [files, setFiles] = useState<File[]>([]);
  const [analyzing, setAnalyzing] = useState(false);

  const [planning, setPlanning] = useState(false);
  const [plan, setPlan] = useState<EcomPlan | null>(null);
  const [planRefs, setPlanRefs] = useState<string[]>([]);
  const [cards, setCards] = useState<EcomPlanItem[]>([]);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [runs, setRuns] = useState<Record<string, CardRun>>({});
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, []);

  const platformInfo = platforms.find((item) => item.id === platform);
  const selectedCards = cards.filter((card) => selected[card.id]);
  const allSelected = cards.length > 0 && selectedCards.length === cards.length;
  const stale = Boolean(plan && (plan.platform !== platform || plan.scope !== scope));

  async function makePlan() {
    setPlanning(true);
    setError("");
    setRuns({});
    setProgress("");
    try {
      const result = await buildEcomPlan({
        platform,
        scope,
        limit: 0,
        productName,
        audience,
        sellingPoints,
        styleNote,
        requirement,
        textMode,
        files,
      });
      setPlan(result.plan);
      setPlanRefs(result.referenceUrls);
      setCards(result.plan.items);
      setSelected(Object.fromEntries(result.plan.items.map((item) => [item.id, true])));
      if (result.plan.mode === "fallback") {
        const refunded =
          result.billing?.refunded && result.billing.points > 0
            ? `本次消耗的 ${result.billing.points} 点已自动退回。`
            : "";
        toast({
          tone: "warning",
          title: "已用本地模板生成方案",
          description: [result.plan.notice, refunded].filter(Boolean).join(" "),
        });
      } else {
        toast({
          tone: "success",
          title: "方案已生成",
          description: `共 ${result.plan.items.length} 张图，可勾选后批量生图。`,
        });
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPlanning(false);
      void refreshUser();
    }
  }

  function submitPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (planning) return;
    if (!files.length && !requirement.trim() && !productName.trim()) {
      setError("请上传商品图，或至少填写商品名 / 需求描述");
      return;
    }
    if (!requireLogin(() => void makePlan())) return;
    void makePlan();
  }

  async function optimize() {
    if (analyzing) return;
    if (!files.length && !requirement.trim()) {
      setError("请先上传商品图或填写需求描述");
      return;
    }
    setAnalyzing(true);
    setError("");
    try {
      const result = await analyzeProduct({ text: requirement, files });
      setRequirement(result.description);
      if (!audience.trim() && result.audience) setAudience(result.audience);
      if (!sellingPoints.trim() && result.features.length) {
        setSellingPoints(result.features.join("\n"));
      }
      toast({
        tone: "success",
        title: "商品信息已整理",
        description: result.summary || "已补充卖点、人群与使用场景。",
      });
    } catch (cause) {
      toast({ tone: "error", title: "产品分析失败", description: errorMessage(cause) });
    } finally {
      setAnalyzing(false);
      void refreshUser();
    }
  }

  function updateCard(id: string, patch: Partial<EcomPlanItem>) {
    setCards((prev) => prev.map((card) => (card.id === id ? { ...card, ...patch } : card)));
  }

  function toggleAll() {
    const next = !allSelected;
    setSelected(Object.fromEntries(cards.map((card) => [card.id, next])));
  }

  async function runCard(card: EcomPlanItem, signal: AbortSignal): Promise<boolean> {
    setRuns((prev) => ({
      ...prev,
      [card.id]: { status: "running", assets: [], generationId: prev[card.id]?.generationId ?? null },
    }));
    try {
      const record = await createGeneration({
        type: "image",
        prompt: card.prompt,
        negativePrompt: card.negativePrompt,
        aspectRatio: card.aspectRatio,
        resolution,
        provider,
        referenceUrls: planRefs,
        scene: "ecom_plan",
        ecomPlatform: plan?.platform ?? platform,
        role: card.role,
        cardId: card.id,
      });
      setRuns((prev) => ({
        ...prev,
        [card.id]: {
          status: "running",
          assets: [],
          generationId: record.id,
        },
      }));

      let assets = record.assets ?? [];
      if (record.state === "failed") throw new Error(record.message || "生成失败");
      if (record.state !== "succeeded" || !assets.length) {
        const status = await waitForGenerationResult("image", record.provider_task_id, { signal });
        assets = status.assets ?? [];
        if (!assets.length) throw new Error(status.message || "生成失败");
      }
      if (signal.aborted) return false;

      setRuns((prev) => ({
        ...prev,
        [card.id]: { status: "succeeded", assets, generationId: record.id },
      }));
      void refreshUser();
      return true;
    } catch (cause) {
      if (signal.aborted) return false;
      if (cause instanceof DOMException && cause.name === "AbortError") return false;
      setRuns((prev) => ({
        ...prev,
        [card.id]: {
          status: "failed",
          assets: [],
          generationId: prev[card.id]?.generationId ?? null,
          error: errorMessage(cause),
        },
      }));
      return false;
    }
  }

  async function runBatch(chosen: EcomPlanItem[]) {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setGenerating(true);
    setError("");
    try {
      for (let index = 0; index < chosen.length; index += 1) {
        if (controller.signal.aborted) break;
        const card = chosen[index];
        setProgress(`正在生成 ${index + 1}/${chosen.length}：${card.title}`);
        await runCard(card, controller.signal);
      }
      if (!controller.signal.aborted) {
        toast({
          tone: "success",
          title: "批量出图结束",
          description: "失败的卡片可在卡片内单独重试。",
        });
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setGenerating(false);
        setProgress("");
      }
    }
  }

  function generateSelected() {
    if (!plan || generating) return;
    if (!selectedCards.length) {
      setError("请至少勾选一张图");
      return;
    }
    if (!requireLogin(() => void runBatch(selectedCards))) return;
    void runBatch(selectedCards);
  }

  async function runSingle(card: EcomPlanItem) {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setGenerating(true);
    setError("");
    setProgress(`正在生成：${card.title}`);
    try {
      await runCard(card, controller.signal);
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setGenerating(false);
        setProgress("");
      }
    }
  }

  function retryCard(card: EcomPlanItem) {
    if (generating) return;
    if (!requireLogin(() => void runSingle(card))) return;
    void runSingle(card);
  }

  function cancel() {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setGenerating(false);
    setProgress("");
    setError("已停止生成后续图片，已提交的任务仍会在生成记录中。");
  }

  const doneCards = cards.filter((card) => (runs[card.id]?.assets.length ?? 0) > 0);
  const failedCards = cards.filter((card) => runs[card.id]?.status === "failed");

  const resultPanel = (
    <div className="space-y-3">
      {generating ? (
        <div className="rounded-[10px] border border-dashed border-hairline bg-surface-muted px-4 py-6 text-center">
          <span className="mx-auto block h-8 w-8 animate-spin rounded-full border-2 border-brand/20 border-t-brand" />
          <p className="mt-2 text-[12px] text-ink-muted">{progress || "正在生成…"}</p>
          <Button type="button" variant="outline" size="sm" className="mt-3" onClick={cancel}>
            停止后续生成
          </Button>
        </div>
      ) : null}

      {doneCards.length ? (
        <div className="space-y-3">
          {doneCards.map((card) => (
            <div key={card.id} className="rounded-[10px] border border-hairline bg-surface p-3">
              <p className="text-[12px] font-medium text-ink-strong">
                {card.role} · {card.title}
              </p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {runs[card.id]?.assets.map((asset, index) => (
                  <div key={`${card.id}-${asset.url}-${index}`} className="overflow-hidden rounded-[8px] border border-hairline">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={assetUrl(asset.url)}
                      alt={`${card.title} 结果`}
                      className="h-28 w-full bg-surface-muted object-contain"
                    />
                    <div className="flex items-center justify-between px-2 py-1">
                      <a
                        href={assetUrl(asset.url)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] text-brand"
                      >
                        原图
                      </a>
                      {runs[card.id]?.generationId ? (
                        <button
                          type="button"
                          onClick={() =>
                            void downloadGenerationAsset(runs[card.id]!.generationId!, index)
                          }
                          className="text-[11px] text-ink-muted transition hover:text-brand"
                        >
                          下载
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
          <Link href="/console/records/generation" className="inline-block text-[12px] text-brand">
            前往生成记录 ›
          </Link>
        </div>
      ) : null}

      {failedCards.length ? (
        <div className="rounded-[10px] border border-danger/30 bg-danger-soft/40 px-3 py-2">
          <p className="text-[11px] text-danger">
            失败 {failedCards.length} 张：{failedCards.map((card) => card.role).join("、")}
          </p>
        </div>
      ) : null}

      {!generating && !doneCards.length && !failedCards.length ? (
        <div className="rounded-[10px] border border-dashed border-hairline bg-surface-muted px-4 py-12 text-center text-[12px] leading-5 text-ink-dim">
          生成视觉方案后，勾选卡片批量出图，结果会展示在这里。
        </div>
      ) : null}
    </div>
  );

  return (
    <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
      <section className="rounded-[14px] border border-hairline bg-surface p-5 sm:p-6">
        <ToolHeaderBlock
          title="AI图文带货 · Skill 方案出图"
          desc="按电商平台与产出范围，先由文案模型生成主图 / 详情页各类图的提示词，再逐张调用生图模型"
          cost={planCost}
        />

        <form onSubmit={submitPlan} className="mt-5 space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-[12px] text-ink-muted">
              电商平台
              <select
                value={platform}
                onChange={(event) => setPlatform(event.target.value as EcommercePlatformId)}
                className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
              >
                {groups.map((group) => (
                  <optgroup key={group.group} label={group.label}>
                    {group.platforms.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <label className="text-[12px] text-ink-muted">
              产出范围
              <select
                value={scope}
                onChange={(event) => setScope(event.target.value as EcomScope)}
                className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
              >
                <option value="main">主图（5 张）</option>
                <option value="detail">详情页（5 张）</option>
                <option value="both">主图 + 详情页（10 张）</option>
              </select>
            </label>
            <label className="text-[12px] text-ink-muted">
              画面文字
              <select
                value={textMode}
                onChange={(event) => setTextMode(event.target.value as EcomTextMode)}
                className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
              >
                <option value="blank">留白排版（推荐）</option>
                <option value="model">模型写入短标题</option>
              </select>
            </label>
          </div>

          {platformInfo ? (
            <p className="rounded-[8px] bg-surface-muted px-3 py-2 text-[11px] leading-5 text-ink-dim">
              {platformInfo.playbook}
            </p>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-[12px] text-ink-muted">
              商品名
              <input
                value={productName}
                onChange={(event) => setProductName(event.target.value)}
                placeholder="例如：316 不锈钢保温杯 500ml"
                className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2.5 text-[12px] text-ink-strong outline-none placeholder:text-ink-dim focus:border-brand"
              />
            </label>
            <label className="text-[12px] text-ink-muted">
              目标人群
              <input
                value={audience}
                onChange={(event) => setAudience(event.target.value)}
                placeholder="例如：通勤白领、学生党、送礼人群"
                className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2.5 text-[12px] text-ink-strong outline-none placeholder:text-ink-dim focus:border-brand"
              />
            </label>
          </div>

          <label className="block text-[12px] text-ink-muted">
            真实卖点
            <textarea
              rows={2}
              value={sellingPoints}
              onChange={(event) => setSellingPoints(event.target.value)}
              placeholder="每行一个，只写能核实的信息，例如：24 小时保温 / 316 不锈钢内胆 / 一键弹盖"
              className="mt-1.5 w-full resize-none rounded-[8px] border border-hairline bg-surface px-2.5 py-2 text-[12px] leading-5 text-ink-strong outline-none placeholder:text-ink-dim focus:border-brand"
            />
            <span className="mt-1 block text-[11px] font-normal text-ink-dim">
              未提供的资质、检测、销量、价格、功效不会写进方案，避免违规
            </span>
          </label>

          <label className="block text-[12px] text-ink-muted">
            风格偏好（选填）
            <input
              value={styleNote}
              onChange={(event) => setStyleNote(event.target.value)}
              placeholder="例如：奶油风、留白排版、高级灰背景、自然光"
              className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2.5 text-[12px] text-ink-strong outline-none placeholder:text-ink-dim focus:border-brand"
            />
          </label>

          <div className="block text-[12px] font-medium text-ink">
            <label htmlFor="ecom-plan-requirement">需求描述（选填）</label>
            <div className="relative mt-1.5">
              <textarea
                id="ecom-plan-requirement"
                rows={4}
                value={requirement}
                onChange={(event) => setRequirement(event.target.value)}
                placeholder="例如：主图要干净有质感，详情页讲清保温原理与通勤场景；不希望出现夸张促销和价格信息"
                className="w-full resize-none rounded-[10px] border border-hairline bg-surface-muted px-3.5 pb-11 pt-3 text-[13px] leading-6 text-ink-strong outline-none placeholder:text-ink-dim focus:border-brand"
              />
              <div className="absolute bottom-2.5 right-2.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void optimize()}
                  disabled={analyzing}
                  className="bg-surface/90 shadow-sm backdrop-blur"
                >
                  {analyzing ? "分析中…" : `AI整理商品信息 · ${analysisCost} 点`}
                </Button>
              </div>
            </div>
          </div>

          <MultiUpload files={files} onChange={setFiles} />

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-[12px] text-ink-muted">
              出图清晰度
              <select
                value={resolution}
                onChange={(event) => setResolution(event.target.value)}
                className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
              >
                {["1k", "2k", "4k"].map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </label>
            <div className="sm:col-span-2">
              <ProviderField providers={providers} provider={provider} onChange={setProvider} />
            </div>
          </div>

          <Button type="submit" variant="brand" size="lg" className="w-full" disabled={planning}>
            {planning ? (
              <>
                <span className="mr-1.5 h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                正在生成方案…
              </>
            ) : (
              `生成视觉方案（${planCost} 点 · 不生图）`
            )}
          </Button>
          <p className="text-[11px] leading-5 text-ink-dim">
            方案阶段按次扣点，文案模型不可用回退本地模板时会自动退回；勾选卡片出图时按 {imageCost} 点 / 张另计。
          </p>
          {error ? <p className="text-[11px] leading-5 text-danger">{error}</p> : null}
        </form>

        {plan ? (
          <div className="mt-6 space-y-4">
            <div
              className={cn(
                "rounded-[10px] border px-3.5 py-3",
                plan.mode === "fallback"
                  ? "border-warning/40 bg-warning-soft/40"
                  : "border-brand/20 bg-brand-soft/40",
              )}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                  {plan.platformLabel}
                </span>
                <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                  {plan.items.length} 张
                </span>
                <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                  {plan.mode === "skill" ? "Skill 方案" : "本地模板"}
                </span>
                <span className="text-[12px] font-semibold text-ink-strong">{plan.productName}</span>
              </div>
              <p className="mt-1.5 text-[11px] leading-5 text-ink-muted">{plan.notice}</p>
              <p className="mt-1 text-[11px] leading-5 text-ink-muted">
                成交驱动力：{plan.drivingForce}
              </p>
              <p className="mt-1 line-clamp-3 text-[11px] leading-5 text-ink-dim">风格锁：{plan.styleLock}</p>
              {plan.assumptions.length || plan.blocked.length ? (
                <details className="mt-2">
                  <summary className="cursor-pointer text-[11px] text-ink-muted">查看假设与不写的声明</summary>
                  <ul className="mt-1 space-y-1 text-[11px] leading-5 text-ink-dim">
                    {plan.assumptions.map((item) => (
                      <li key={item}>· {item}</li>
                    ))}
                    {plan.blocked.map((item) => (
                      <li key={item} className="text-warning">
                        · 不写：{item}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
              {stale ? (
                <p className="mt-2 text-[11px] text-warning">
                  平台已更改，当前方案仍属于「{plan.platformLabel}」，请重新生成方案。
                </p>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-hairline bg-surface-muted px-3 py-2.5">
              <label className="flex items-center gap-2 text-[12px] text-ink-muted">
                <input type="checkbox" checked={allSelected} onChange={toggleAll} className="h-4 w-4" />
                全选（已选 {selectedCards.length}/{cards.length}）
              </label>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-ink-dim">{resolution} 清晰度</span>
                {generating ? (
                  <Button type="button" variant="outline" size="sm" onClick={cancel}>
                    停止
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="brand"
                  size="sm"
                  onClick={generateSelected}
                  disabled={generating || !selectedCards.length}
                >
                  {generating
                    ? "生成中…"
                    : `生成所选（${selectedCards.length} 张 · ${selectedCards.length * imageCost} 点）`}
                </Button>
              </div>
            </div>

            <div className="space-y-3">
              {cards.map((card) => (
                <PlanCard
                  key={card.id}
                  card={card}
                  selected={Boolean(selected[card.id])}
                  run={runs[card.id]}
                  busy={generating}
                  onToggle={() =>
                    setSelected((prev) => ({ ...prev, [card.id]: !prev[card.id] }))
                  }
                  onUpdate={(patch) => updateCard(card.id, patch)}
                  onRetry={() => retryCard(card)}
                />
              ))}
            </div>
          </div>
        ) : null}

        <div className="mt-4 xl:hidden">{resultPanel}</div>
      </section>

      <aside className="hidden xl:block xl:sticky xl:top-20">
        <div className="rounded-[14px] border border-hairline bg-surface p-5">
          <div className="flex items-center justify-between">
            <p className="text-[13px] font-semibold text-ink-strong">出图结果</p>
            <span className="text-[11px] text-ink-dim">{imageCost} 点 / 张</span>
          </div>
          <div className="mt-4">{resultPanel}</div>
        </div>
      </aside>
    </div>
  );
}

export function EcomGalleryTool() {
  const [tab, setTab] = useState<"plan" | "quick">("plan");

  return (
    <div className="space-y-4">
      <div className="inline-flex rounded-[10px] border border-hairline bg-surface p-1">
        <button
          type="button"
          onClick={() => setTab("plan")}
          className={cn(
            "rounded-[8px] px-3 py-1.5 text-[12px] font-medium transition",
            tab === "plan" ? "bg-brand-soft text-brand-strong" : "text-ink-muted hover:text-ink",
          )}
        >
          Skill 方案出图
        </button>
        <button
          type="button"
          onClick={() => setTab("quick")}
          className={cn(
            "rounded-[8px] px-3 py-1.5 text-[12px] font-medium transition",
            tab === "quick" ? "bg-brand-soft text-brand-strong" : "text-ink-muted hover:text-ink",
          )}
        >
          快速单图
        </button>
      </div>
      {tab === "plan" ? <EcomPlanTool /> : <EcomQuickTool />}
    </div>
  );
}

function EcomQuickTool() {
  const { costOf } = useSite();
  const { requireLogin, refreshUser, user } = useAuth();
  const { toast } = useToast();
  const { providers, provider, setProvider } = useImageProviders();
  const imageCost = costOf("ecom_gallery", 12);
  const copyCost = costOf("commerce_script", 8);
  const cost = imageCost + copyCost;
  const analysisCost = costOf("product_analysis", 10);

  const [files, setFiles] = useState<File[]>([]);
  const [requirement, setRequirement] = useState("");
  const [platform, setPlatform] = useState("douyin");
  const [aspect, setAspect] = useState<string>(DEFAULT_IMAGE_ASPECT_RATIO);
  const [resolution, setResolution] = useState("4k");
  const [analyzing, setAnalyzing] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [assets, setAssets] = useState<GenerationAsset[]>([]);
  const [copy, setCopy] = useState<ReverseSubmitResult | null>(null);
  const [copyError, setCopyError] = useState("");
  const [generationId, setGenerationId] = useState<number | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, []);

  async function run() {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(true);
    setError("");
    setCopyError("");
    setAssets([]);
    setCopy(null);
    setGenerationId(null);

    try {
      const platformLabel = GALLERY_PLATFORMS.find((item) => item.value === platform)?.label ?? "";
      const record = await composeGeneration({
        mode: "ecom_gallery",
        files,
        prompt: requirement,
        style: platform,
        aspectRatio: aspect,
        resolution,
        provider,
      });
      setGenerationId(record.id);
      void refreshUser();

      const copyPromise = reverseUrl({
          operation: "commerce_script",
          platform: platformLabel,
          mediaType: record.reference_urls?.[0] ? "image" : "text",
          url: record.reference_urls?.[0] ?? "",
          content: requirement,
        })
        .catch((cause: unknown) => {
          setCopyError(errorMessage(cause));
          return null;
        });

      let generatedAssets: GenerationAsset[] = [];
      if (record.state === "succeeded" && record.assets?.length) {
        generatedAssets = record.assets;
      } else if (record.state === "failed") {
        throw new Error(record.message || "生成失败");
      } else {
        const status = await waitForGenerationResult("image", record.provider_task_id, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        generatedAssets = status.assets ?? [];
      }
      setAssets(generatedAssets);
      void refreshUser();

      const copyResult = await copyPromise;
      if (controller.signal.aborted) return;
      if (copyResult) setCopy(copyResult);
      void refreshUser();
      toast({ tone: "success", title: "生成完成", description: "图片与文案已生成。" });
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setError(errorMessage(cause));
      void refreshUser();
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setBusy(false);
      }
    }
  }

  function submit() {
    if (busy) return;
    if (!files.length) {
      setError("请先上传商品图片");
      return;
    }
    if (!requireLogin(() => void run())) return;
    void run();
  }

  async function analyze() {
    if (analyzing) return;
    if (!files.length && !requirement.trim()) {
      setError("请先上传商品图或填写需求描述");
      return;
    }
    if (!requireLogin(() => void optimize())) return;
    void optimize();
  }

  async function optimize() {
    setAnalyzing(true);
    setError("");
    try {
      const result = await analyzeProduct({ text: requirement, files });
      setRequirement(result.description);
      toast({
        tone: "success",
        title: "需求描述已优化",
        description: result.summary || "已结合商品图整理卖点、人群与使用场景。",
      });
    } catch (cause) {
      toast({ tone: "error", title: "产品分析失败", description: errorMessage(cause) });
    } finally {
      setAnalyzing(false);
      void refreshUser();
    }
  }

  function cancel() {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setBusy(false);
    setError("已取消等待，任务可能仍在后台处理，可稍后在生成记录中查看。");
  }

  const resultPanel = (
    <div className="space-y-3">
      <ResultPanel
        busy={busy}
        error={error}
        assets={assets}
        generationId={generationId}
        emptyHint="生成的电商图片与带货文案会展示在这里。"
        onRetry={submit}
        onCancel={cancel}
      />
      {copy ? (
        <div className="rounded-[10px] border border-hairline bg-surface p-4">
          <p className="text-[12px] font-semibold text-ink-strong">带货文案</p>
          <div className="mt-2">
            <ResultView
              prompt={copy.prompt ?? ""}
              negativePrompt={copy.negative_prompt}
              analysis={copy.analysis}
              promptLabel="完整文案"
            />
          </div>
        </div>
      ) : copyError ? (
        <p className="text-[11px] leading-5 text-danger">文案生成失败：{copyError}</p>
      ) : null}
    </div>
  );

  return (
    <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
      <section className="rounded-[14px] border border-hairline bg-surface p-5 sm:p-6">
        <ToolHeaderBlock
          title="AI图文带货 · 快速单图"
          desc="不上方案，直接按平台生成一张带货图与文案；需要主图/详情页整套方案请用「Skill 方案出图」"
          cost={cost}
        />

        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          className="mt-5 space-y-4"
        >
          <MultiUpload files={files} onChange={setFiles} />

          <div className="block text-[12px] font-medium text-ink">
            <label htmlFor="ecom-requirement">需求描述</label>
            <div className="relative mt-2">
              <textarea
                id="ecom-requirement"
                rows={5}
                value={requirement}
                onChange={(event) => setRequirement(event.target.value)}
                placeholder="例如：轻便保温杯，24 小时保温、不漏水，通勤白领自用；希望画面干净有质感，突出秋冬随身热饮的场景感，文案讲清真实使用体验和适用人群"
                className="w-full resize-none rounded-[10px] border border-hairline bg-surface-muted px-3.5 pb-12 pt-3 text-[13px] leading-6 text-ink-strong outline-none placeholder:text-ink-dim focus:border-brand"
              />
              <div className="absolute bottom-2.5 right-2.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void analyze()}
                  disabled={analyzing}
                  className="bg-surface/90 shadow-sm backdrop-blur"
                >
                  {analyzing ? (
                    <>
                      <span className="mr-1.5 h-3 w-3 animate-spin rounded-full border-2 border-brand/30 border-t-brand" />
                      分析中…
                    </>
                  ) : (
                    `AI分析产品 · ${analysisCost} 点`
                  )}
                </Button>
              </div>
            </div>
            <p className="mt-1.5 text-[11px] font-normal text-ink-dim">
              AI 会结合上传的商品图，把需求整理成卖点、人群与场景更清晰的描述；按次扣点，失败自动退回
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-[12px] text-ink-muted">
              带货类型
              <select
                value={platform}
                onChange={(event) => setPlatform(event.target.value)}
                className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
              >
                {GALLERY_PLATFORMS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-[12px] text-ink-muted">
              画面比例
              <select
                value={aspect}
                onChange={(event) => setAspect(event.target.value)}
                className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
              >
                {IMAGE_ASPECT_RATIOS.map((item) => (
                  <option key={item}>{item}</option>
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
                {["1k", "2k", "4k"].map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </label>
            <ProviderField providers={providers} provider={provider} onChange={setProvider} />
          </div>

          <Button type="submit" variant="brand" size="lg" className="w-full" disabled={busy}>
            {busy ? (
              <>
                <span className="mr-1.5 h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                生成中…
              </>
            ) : (
              `开始生成（消耗 ${cost} 点）`
            )}
          </Button>
          <p className="text-[11px] leading-5 text-ink-dim">
            含生图 {imageCost} 点 + 带货文案 {copyCost} 点；图片或文案失败时对应点数会自动退回。
          </p>
          <div className="text-[11px] text-ink-dim">
            {user ? `剩余点数：${user.points}` : "未登录时会先弹出登录"}
          </div>
        </form>

        <div className="mt-4 xl:hidden">{resultPanel}</div>
      </section>

      <aside className="hidden xl:block xl:sticky xl:top-20">
        <div className="rounded-[14px] border border-hairline bg-surface p-5">
          <div className="flex items-center justify-between">
            <p className="text-[13px] font-semibold text-ink-strong">结果</p>
            <span className="text-[11px] text-ink-dim">{cost} 点</span>
          </div>
          <div className="mt-4">{resultPanel}</div>
        </div>
      </aside>
    </div>
  );
}
