"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type DragEvent, type FormEvent, type KeyboardEvent } from "react";

import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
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
import {
  DEFAULT_IMAGE_ASPECT_RATIO,
  DEFAULT_VIDEO_ASPECT_RATIO,
  IMAGE_ASPECT_RATIOS,
  VIDEO_ASPECT_RATIOS,
} from "@/lib/aspect-ratios";
import { cn } from "@/lib/utils";
import { ResultView } from "./ResultView";
import { videoCopyPlatforms } from "./data";
import { useAuth, useSite } from "./providers";

type MediaType = "video" | "image" | "audio" | "text";

type ToolSettingField = {
  key: string;
  label: string;
  options: { value: string; label: string; note?: string }[];
};

type ToolConfig = {
  title: string;
  desc: string;
  operation: string;
  mediaType: MediaType;
  placeholder: string;
  hints: string[];
  examples: string[];
  uploadAccept?: string;
  uploadText?: string;
  uploadMediaType?: MediaType;
  extractAudio?: boolean;
  uploadOnly?: boolean;
  inputLabel?: string;
  inputRows?: number;
  uploadTitle?: string;
  uploadHint?: string;
  variants?: { label: string; operation: string }[];
  settings?: ToolSettingField[];
  customSetting?: {
    key: string;
    label: string;
    placeholder: string;
    whenKey: string;
    whenValue: string;
  };
};

const reverseConfigs: Record<string, ToolConfig> = {
  video_script_reverse: {
    title: "视频文案提取",
    desc: "粘贴抖音、小红书、快手、B站等平台视频链接，或上传本地视频，提取口播并拆解镜头节奏与可复用脚本",
    operation: "video_script_reverse",
    mediaType: "video",
    placeholder: "粘贴抖音、小红书、快手、B站等平台的视频链接",
    inputLabel: "内容链接",
    inputRows: 2,
    uploadTitle: "上传本地视频提取文案",
    uploadHint: "拖拽视频到此处，或点击选择本地视频，支持常见视频格式",
    hints: ["脚本结构", "口播拆解", "镜头节奏"],
    examples: [
      "粘贴一条抖音带货视频链接，拆解开场钩子、卖点和镜头节奏",
      "把这段口播文案整理成分镜脚本，标注景别与字幕重点",
    ],
    uploadAccept: "video/*",
    uploadText: "选择视频文件",
    extractAudio: true,
    settings: [
      {
        key: "platform",
        label: "视频平台",
        options: videoCopyPlatforms.map((item) => ({ value: item.key, label: item.label })),
      },
    ],
    variants: [
      { label: "通用剧本", operation: "video_script_reverse" },
      { label: "口播复刻", operation: "talking_video_reverse" },
      { label: "舞蹈动作", operation: "dance_action_reverse" },
      { label: "短剧反推", operation: "drama_script_reverse" },
      { label: "带货视频", operation: "commerce_video_reverse" },
    ],
  },
  image_prompt: {
    title: "图片提示词反推",
    desc: "上传图片，解析主题构图、风格光线并生成相似图片提示词",
    operation: "image_prompt",
    mediaType: "image",
    placeholder: "",
    hints: ["主题构图", "风格光线", "相似提示词"],
    examples: [],
    uploadOnly: true,
    uploadTitle: "上传图片，反推提示词",
    uploadHint: "拖拽图片到此处，或点击选择本地图片，支持 JPG / PNG / WEBP 等常见格式",
    uploadAccept: "image/*",
    uploadText: "选择图片",
  },
  video_prompt: {
    title: "视频提示词反推",
    desc: "上传视频，解析镜头语言、节奏画风并生成分镜提示词",
    operation: "video_prompt",
    mediaType: "video",
    placeholder: "",
    hints: ["镜头语言", "节奏", "画风", "分镜提示词"],
    examples: [],
    uploadOnly: true,
    uploadTitle: "上传视频，反推提示词",
    uploadHint: "拖拽视频到此处，或点击选择本地视频，支持 MP4 / MOV / WEBM 等常见格式",
    uploadAccept: "video/*",
    uploadText: "选择视频",
  },
  audio_extract: {
    title: "音频转文案",
    desc: "上传音频后转成可编辑的分段文案",
    operation: "audio_extract",
    mediaType: "audio",
    placeholder: "可粘贴音频链接，或直接上传音频文件",
    hints: ["口播文字", "分段", "重点标记"],
    examples: ["上传一段口播音频，转成带时间轴的分段文案"],
    uploadAccept: "audio/*",
    uploadText: "上传音频转文案",
  },
  rewrite: {
    title: "文案改写",
    desc: "智能改写文案，优化表达与卖点",
    operation: "rewrite",
    mediaType: "text",
    placeholder: "粘贴需要改写的文案内容",
    hints: ["结构优化", "卖点强化", "表达润色"],
    examples: ["这件外套真的很显瘦，面料舒服，秋冬通勤都能穿，喜欢的姐妹冲。"],
  },
  commerce_script: {
    title: "电商脚本",
    desc: "生成开场钩子、卖点拆解和行动引导",
    operation: "commerce_script",
    mediaType: "text",
    placeholder: "输入商品名称、卖点和目标人群",
    hints: ["开场钩子", "卖点拆解", "行动引导"],
    examples: ["保温杯，24 小时保温，目标人群是通勤白领，主打轻便不漏水。"],
  },
  seeding_article: {
    title: "AI种草文章",
    desc: "结合产品图与需求，按文章类型、平台和篇幅生成真实体验感的种草文章",
    operation: "seeding_article",
    mediaType: "text",
    placeholder: "补充产品名称、核心卖点、目标人群、使用场景或真实体验细节",
    hints: ["标题", "使用体验", "卖点拆解", "话题标签"],
    examples: [
      "通勤保温杯，24 小时保温，轻便不漏水，目标人群是 25-35 岁上班族，主打秋冬随身热饮。",
      "周末露营折叠椅，收纳轻便，承重 120kg，适合带娃家庭和露营新手，主打一拉即开。",
    ],
    uploadAccept: "image/*",
    uploadText: "上传产品图",
    uploadMediaType: "image",
    settings: [
      {
        key: "article_type",
        label: "文章类型",
        options: [
          { value: "recommend", label: "种草推荐" },
          { value: "review", label: "测评体验" },
          { value: "list", label: "清单合集" },
          { value: "scenario", label: "场景解决方案" },
          { value: "compare", label: "对比推荐" },
          { value: "unboxing", label: "开箱体验" },
          { value: "howto", label: "使用教程" },
          { value: "pitfalls", label: "避坑指南" },
          { value: "new", label: "新品上新" },
          { value: "gift", label: "送礼推荐" },
          { value: "season", label: "季节场景" },
          { value: "repurchase", label: "复购推荐" },
          { value: "custom", label: "自定义" },
        ],
      },
      {
        key: "article_platform",
        label: "发布平台",
        options: [
          { value: "wechat", label: "公众号推文", note: "结构完整、适合深度阅读" },
          { value: "xiaohongshu", label: "小红书长文", note: "真实种草、有使用场景" },
          { value: "zhihu", label: "知乎好物", note: "理性推荐、讲清选择逻辑" },
          { value: "private", label: "私域社群", note: "熟客语气、可信推荐" },
        ],
      },
      {
        key: "article_length",
        label: "文章长度",
        options: [
          { value: "short", label: "短文章（500-700字）" },
          { value: "standard", label: "标准文章（800-1000字）" },
          { value: "long", label: "深度长文（1000-1500字）" },
        ],
      },
    ],
    customSetting: {
      key: "custom_type",
      label: "自定义类型",
      placeholder: "例如：换季衣柜整理分享",
      whenKey: "article_type",
      whenValue: "custom",
    },
  },
};

const generationConfigs: Record<string, { type: "video" | "image"; title: string; desc: string; placeholder: string }> = {
  generate_video: {
    type: "video",
    title: "生成视频",
    desc: "填写提示词生成视频，参考图可选",
    placeholder: "描述画面、人物、场景和镜头节奏",
  },
  generate_image: {
    type: "image",
    title: "生成图片",
    desc: "填写提示词生成图片，参考图可选；上传参考图可复刻同款风格",
    placeholder: "描述画面主体、风格、构图和光影，或上传参考图复刻同款",
  },
};

function downloadText(fileName: string, content: string) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function ToolWorkbench({ tool, initialPrompt = "" }: { tool: string; initialPrompt?: string }) {
  const config = reverseConfigs[tool];
  const generation = generationConfigs[tool];
  const { costOf } = useSite();
  const { user, requireLogin, refreshUser } = useAuth();
  const { toast } = useToast();

  const [operation, setOperation] = useState(config?.operation ?? "");
  const [input, setInput] = useState(initialPrompt);
  const [file, setFile] = useState<File | null>(null);
  const [extractAudio, setExtractAudio] = useState(config?.extractAudio ?? false);
  const [settings, setSettings] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (config?.settings ?? []).map((field) => [field.key, field.options[0]?.value ?? ""]),
    ),
  );

  const [aspect, setAspect] = useState<string>(
    generation?.type === "image" ? DEFAULT_IMAGE_ASPECT_RATIO : DEFAULT_VIDEO_ASPECT_RATIO,
  );
  const [duration, setDuration] = useState(10);
  const [resolution, setResolution] = useState(generation?.type === "image" ? "4k" : "720p");
  const [providers, setProviders] = useState<GenerationProvider[]>([]);
  const [provider, setProvider] = useState("");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ReverseTask | null>(null);
  const [assets, setAssets] = useState<GenerationAsset[]>([]);
  const [generationId, setGenerationId] = useState<number | null>(null);
  const [startedAt, setStartedAt] = useState(0);
  const [now, setNow] = useState(0);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);
  const controllerRef = useRef<AbortController | null>(null);

  const isGeneration = Boolean(generation);
  const scene = generation?.type === "image" ? "image_generate" : "video_generate";
  const cost = isGeneration ? costOf(scene, generation?.type === "image" ? 8 : 10, resolution) : costOf(operation, 10);

  useEffect(() => {
    if (!busy || !isGeneration) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [busy, isGeneration]);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, []);

  const userId = user?.id;
  useEffect(() => {
    if (generation?.type !== "video" || !userId) return;
    let active = true;
    generationProviders()
      .then((list) => {
        if (!active) return;
        setProviders(list);
        setProvider((current) => current || list[0]?.provider || "");
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [generation?.type, userId]);

  const progress = isGeneration && busy && startedAt
    ? Math.min(92, Math.max(2, Math.round(((now || startedAt) - startedAt) / 600000 * 100)))
    : 0;

  const uploadOnly = Boolean(config?.uploadOnly);
  const isVideoUpload = (config?.uploadAccept ?? "").startsWith("video/");
  const mediaLabel = isVideoUpload ? "视频" : "图片";

  if (!config && !generation) {
    return (
      <section className="rounded-[14px] border border-hairline bg-surface px-6 py-16 text-center">
        <p className="text-[15px] font-medium text-ink-strong">工具不存在或已下线</p>
        <Link href="/console/" className="mt-4 inline-block text-[12px] text-brand">
          ‹ 返回工作台
        </Link>
      </section>
    );
  }

  const platformField = config?.settings?.find(
    (field) => field.key === "platform" || field.key === "article_platform",
  );
  const platformLabel = platformField
    ? platformField.options.find((option) => option.value === settings[platformField.key])?.label ?? ""
    : "";
  const settingNote = platformField
    ? platformField.options.find((option) => option.value === settings[platformField.key])?.note ?? ""
    : "";
  const settingsFields =
    config?.settings?.filter((field) => !(tool === "video_script_reverse" && field.key === "platform")) ?? [];

  async function run() {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const content = input.trim();
    setBusy(true);
    setError("");
    setResult(null);
    setAssets([]);
    setGenerationId(null);
    setStartedAt(Date.now());
    setNow(Date.now());
    setMobileOpen(true);

    try {
      if (generation) {
        const record = await createGeneration({
          type: generation.type,
          prompt: content,
          aspectRatio: aspect,
          duration,
          resolution,
          provider: generation.type === "video" ? provider : undefined,
          file,
        });
        setGenerationId(record.id);
        void refreshUser();
        if (!record.provider_task_id) {
          throw new Error("生成任务已创建，请稍后在生成记录中查看结果");
        }
        const status = await waitForGenerationResult(generation.type, record.provider_task_id, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setAssets(status.assets ?? []);
        void refreshUser();
        toast({ tone: "success", title: "生成完成", description: "结果可在右侧预览或前往生成记录查看。" });
      } else if (config) {
        const common = {
          operation,
          platform: platformLabel,
          mediaType: file ? config.uploadMediaType ?? config.mediaType : config.mediaType,
          content,
          extractAudio,
          settings,
        };
        const submitted = file
          ? await reverseUpload({ ...common, file })
          : await reverseUrl({
              ...common,
              url: /^https?:\/\//i.test(content) ? content : "",
              content: /^https?:\/\//i.test(content) ? "" : content,
            });
        void refreshUser();
        const task = await waitForReverseResult(submitted.task_id, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setResult(task);
        toast({ tone: "success", title: "解析完成", description: "结果已生成，可复制或下载。" });
      }
    } catch (fetchError) {
      if (controller.signal.aborted) return;
      if (fetchError instanceof DOMException && fetchError.name === "AbortError") return;
      setError(errorMessage(fetchError));
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setBusy(false);
      }
    }
  }

  function acceptFile(selected: File | null) {
    if (!selected) {
      setFile(null);
      return;
    }
    const accept = config?.uploadAccept ?? "image/*";
    if (accept.startsWith("video/") && !selected.type.startsWith("video/")) {
      setError("请选择视频文件");
      return;
    }
    if (accept.startsWith("image/") && !selected.type.startsWith("image/")) {
      setError("请选择图片文件");
      return;
    }
    if (accept.startsWith("audio/") && !selected.type.startsWith("audio/")) {
      setError("请选择音频文件");
      return;
    }
    setError("");
    setFile(selected);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragOver(true);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragOver(false);
    acceptFile(event.dataTransfer.files?.[0] ?? null);
  }

  function submit() {
    if (busy) return;
    if (config?.uploadOnly) {
      if (!file) {
        setError(isVideoUpload ? "请先上传视频文件" : "请先上传图片文件");
        return;
      }
    } else if (!input.trim() && !file) {
      setError("请输入内容或上传素材后再提交");
      return;
    }
    if (isGeneration && !input.trim()) {
      setError("请填写生成描述");
      return;
    }
    if (!requireLogin(() => void run())) return;
    void run();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submit();
  }

  function handleEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  }

  function cancel() {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setBusy(false);
    setError("已取消等待，任务可能仍在后台处理，可稍后在记录中查看。");
  }

  function resetFile() {
    setFile(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  const resultBody = (
    <>
      {busy ? (
        <div className="rounded-[10px] border border-dashed border-hairline bg-surface-muted px-4 py-12 text-center">
          <span className="mx-auto block h-9 w-9 animate-spin rounded-full border-2 border-brand/20 border-t-brand" />
          <p className="mt-3 text-[12px] text-ink-muted">
            {isGeneration ? "任务已提交，正在生成…" : "任务已提交，正在解析…"}
          </p>
          {isGeneration ? (
            <div className="mt-4">
              <div className="h-2 w-full overflow-hidden rounded-full bg-surface-sunken">
                <div className="h-full rounded-full bg-brand transition-all duration-500" style={{ width: `${progress}%` }} />
              </div>
              <p className="mt-2 text-[11px] text-ink-dim">{progress}%</p>
            </div>
          ) : null}
          <Button type="button" variant="outline" size="sm" className="mt-4" onClick={cancel}>
            取消等待
          </Button>
        </div>
      ) : error ? (
        <div className="rounded-[10px] border border-danger/30 bg-danger-soft/50 px-4 py-4">
          <p className="text-[12px] leading-5 text-danger">{error}</p>
          <Button type="button" variant="outline" size="sm" className="mt-3" onClick={submit}>
            重试
          </Button>
        </div>
      ) : result ? (
        <div className="space-y-4">
          <ResultView
            prompt={result.prompt}
            negativePrompt={result.negative_prompt}
            analysis={result.analysis}
            promptLabel={config?.operation === "audio_extract" ? "音频转写" : undefined}
          />
          <Button
            type="button"
            variant="outline"
            size="md"
            className="w-full"
            onClick={() => {
              const text = [result.prompt, result.negative_prompt ? `负向提示词：${result.negative_prompt}` : ""]
                .filter(Boolean)
                .join("\n\n");
              downloadText(`${config?.title ?? "解析结果"}.txt`, text);
            }}
          >
            下载结果 .txt
          </Button>
        </div>
      ) : assets.length ? (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {assets.map((asset, index) => (
              <div key={`${asset.url}-${index}`} className="overflow-hidden rounded-[10px] border border-hairline">
                {generation?.type === "video" ? (
                  <video src={assetUrl(asset.url)} controls className="h-52 w-full bg-black object-contain" />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={assetUrl(asset.url)} alt={`生成结果 ${index + 1}`} className="h-52 w-full object-cover" />
                )}
                <div className="flex items-center justify-between border-t border-hairline px-3 py-2">
                  <a href={assetUrl(asset.url)} target="_blank" rel="noreferrer" className="text-[12px] text-brand">
                    打开素材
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
      ) : (
        <div className="rounded-[10px] border border-dashed border-hairline bg-surface-muted px-4 py-12 text-center text-[12px] leading-5 text-ink-dim">
          {isGeneration
            ? "生成结果会展示在这里，也可在生成记录中查看。"
            : uploadOnly
              ? "上传文件并解析后，结构化结果会展示在这里。"
              : "提交内容后，结构化结果会展示在这里。"}
        </div>
      )}
    </>
  );

  return (
    <>
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
        <section className="rounded-[14px] border border-hairline bg-surface p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <Link href="/console/" className="text-[12px] text-brand transition hover:text-brand-strong">
                ‹ 返回工作台
              </Link>
              <h1 className="mt-2 text-[20px] font-semibold text-ink-strong">
                {config?.title ?? generation?.title}
              </h1>
              <p className="mt-1 text-[13px] text-ink-muted">{config?.desc ?? generation?.desc}</p>
            </div>
            <div className="flex items-center gap-2">
              <Link
                href={isGeneration ? "/console/records/generation" : "/console/records"}
                className="rounded-[8px] border border-hairline px-3 py-1.5 text-[12px] text-ink-muted transition hover:text-brand"
              >
                历史记录
              </Link>
              <span className="rounded-full bg-brand-soft px-3 py-1.5 text-[12px] font-medium text-brand-strong">
                {cost} 点 / 次
              </span>
            </div>
          </div>

          {config?.variants ? (
            <div className="hide-scrollbar mt-5 flex gap-2 overflow-x-auto">
              {config.variants.map((item) => (
                <button
                  key={item.operation}
                  type="button"
                  onClick={() => setOperation(item.operation)}
                  aria-pressed={operation === item.operation}
                  className={cn(
                    "shrink-0 rounded-full border px-3.5 py-1.5 text-[12px] transition",
                    operation === item.operation
                      ? "border-brand bg-brand-soft font-medium text-brand-strong"
                      : "border-hairline bg-surface text-ink-muted hover:border-brand/40",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
          ) : null}

          <form onSubmit={handleSubmit} className="mt-5">
            {tool === "video_script_reverse" && platformField ? (
              <label className="mb-4 block text-[12px] font-medium text-ink">
                {platformField.label}
                <select
                  value={settings[platformField.key] ?? platformField.options[0]?.value ?? ""}
                  onChange={(event) =>
                    setSettings((current) => ({ ...current, [platformField.key]: event.target.value }))
                  }
                  className="mt-2 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
                >
                  {platformField.options.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {!uploadOnly ? (
              <>
                <label htmlFor="tool-input" className="text-[12px] font-medium text-ink">
                  {isGeneration ? "生成描述" : config?.inputLabel ?? "内容输入"}
                </label>
                <textarea
                  id="tool-input"
                  rows={isGeneration ? 7 : config?.inputRows ?? 8}
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={handleEnter}
                  placeholder={config?.placeholder ?? generation?.placeholder}
                  className="mt-2 w-full resize-none rounded-[10px] border border-hairline bg-surface-muted px-3.5 py-3 text-[13px] leading-6 text-ink-strong outline-none placeholder:text-ink-dim focus:border-brand"
                />
                {tool !== "video_script_reverse" ? (
                  <p className="mt-1.5 text-[11px] text-ink-dim">Enter 提交，Shift + Enter 换行</p>
                ) : null}
              </>
            ) : null}

            {generation?.type === "video" && providers.length ? (
              <label className="mt-4 block text-[12px] text-ink-muted">
                生成服务商
                <select
                  value={provider}
                  onChange={(event) => setProvider(event.target.value)}
                  className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
                >
                  {providers.map((item) => (
                    <option key={item.id} value={item.provider}>
                      {item.name}
                    </option>
                  ))}
                </select>
                <span className="mt-1.5 block text-[11px] text-ink-dim">
                  由后台已启用的视频接口生成，不自动切换服务商
                </span>
              </label>
            ) : null}

            {isGeneration ? (
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                <label className="text-[12px] text-ink-muted">
                  画面比例
                  <select
                    value={aspect}
                    onChange={(event) => setAspect(event.target.value)}
                    className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
                  >
                    {(generation?.type === "video" ? VIDEO_ASPECT_RATIOS : IMAGE_ASPECT_RATIOS).map((item) => (
                      <option key={item}>{item}</option>
                    ))}
                  </select>
                </label>
                {generation?.type === "video" ? (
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
                ) : null}
                <label className="text-[12px] text-ink-muted">
                  清晰度
                  <select
                    value={resolution}
                    onChange={(event) => setResolution(event.target.value)}
                    className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
                  >
                    {(generation?.type === "video" ? ["480p", "720p", "1080p"] : ["1k", "2k", "4k"]).map((item) => (
                      <option key={item}>{item}</option>
                    ))}
                  </select>
                </label>
              </div>
            ) : null}

            {isGeneration ? (
              <div className="mt-4 rounded-[10px] border border-dashed border-hairline bg-surface-muted p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-[12px] text-ink-muted">
                    {file ? `已选择：${file.name}` : "可选上传参考图片"}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="md"
                      onClick={() => fileRef.current?.click()}
                    >
                      {file ? "更换文件" : "选择参考图"}
                    </Button>
                    {file ? (
                      <Button type="button" variant="ghost" size="md" onClick={resetFile}>
                        移除
                      </Button>
                    ) : null}
                  </div>
                </div>
                <input
                  ref={fileRef}
                  type="file"
                  accept={config?.uploadAccept ?? "image/*"}
                  onChange={(event) => acceptFile(event.target.files?.[0] ?? null)}
                  className="hidden"
                />
              </div>
            ) : config?.uploadAccept ? (
              <div className={uploadOnly ? "mt-0" : "mt-4"}>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => fileRef.current?.click()}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      fileRef.current?.click();
                    }
                  }}
                  onDragOver={handleDragOver}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={handleDrop}
                  className={cn(
                    "cursor-pointer rounded-[14px] border-2 border-dashed text-center transition",
                    uploadOnly ? "px-6 py-10" : "px-5 py-6",
                    dragOver || file
                      ? "border-brand bg-brand-soft shadow-[0_10px_28px_rgba(255,106,0,0.12)]"
                      : "border-brand/35 bg-[linear-gradient(160deg,#fff8f1,#fffdfa)] hover:border-brand hover:shadow-[0_10px_28px_rgba(255,106,0,0.08)]",
                  )}
                >
                  <input
                    ref={fileRef}
                    type="file"
                    accept={config.uploadAccept}
                    onChange={(event) => acceptFile(event.target.files?.[0] ?? null)}
                    onClick={(event) => event.stopPropagation()}
                    className="hidden"
                  />
                  <span
                    className={cn(
                      "mx-auto flex items-center justify-center rounded-full bg-brand text-white shadow-[0_8px_20px_rgba(255,106,0,0.28)]",
                      uploadOnly ? "h-14 w-14 text-[24px]" : "h-11 w-11 text-[19px]",
                    )}
                    aria-hidden
                  >
                    {uploadOnly ? (isVideoUpload ? "▶" : "▧") : "⇪"}
                  </span>
                  <p className={cn("mt-3 font-semibold text-ink-strong", uploadOnly ? "text-[15px]" : "text-[14px]")}>
                    {file ? file.name : config.uploadTitle ?? `上传本地${mediaLabel}`}
                  </p>
                  <p className="mx-auto mt-1.5 max-w-[420px] text-[12px] leading-5 text-ink-muted">
                    {file
                      ? "已选择文件，点击卡片或下方按钮可更换"
                      : config.uploadHint ?? `拖拽${mediaLabel}到此处，或点击选择本地${mediaLabel}`}
                  </p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    <Button
                      type="button"
                      variant={file ? "outline" : "brand"}
                      size="md"
                      onClick={(event) => {
                        event.stopPropagation();
                        fileRef.current?.click();
                      }}
                    >
                      {file ? "更换文件" : config.uploadText ?? "选择文件"}
                    </Button>
                    {file ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="md"
                        onClick={(event) => {
                          event.stopPropagation();
                          resetFile();
                        }}
                      >
                        移除
                      </Button>
                    ) : null}
                  </div>
                  {!file ? (
                    <p className="mt-3 text-[11px] text-ink-dim">
                      {uploadOnly ? `仅支持上传本地${mediaLabel}，无需填写描述` : `支持拖拽上传或点击选择${mediaLabel}`}
                    </p>
                  ) : null}
                </div>
                {config.extractAudio ? (
                  <label className="mt-3 flex items-center gap-2 text-[12px] text-ink-muted">
                    <input
                      type="checkbox"
                      checked={extractAudio}
                      onChange={(event) => setExtractAudio(event.target.checked)}
                      className="h-3.5 w-3.5 accent-brand"
                    />
                    提取音频口播
                  </label>
                ) : null}
              </div>
            ) : null}

            {settingsFields.length ? (
              <div className="mt-4 rounded-[10px] border border-hairline bg-surface-muted p-4">
                <p className="text-[12px] font-medium text-ink">
                  {tool === "seeding_article" ? "文章设置" : "解析设置"}
                </p>
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  {settingsFields.map((field) => (
                    <label key={field.key} className="text-[12px] text-ink-muted">
                      {field.label}
                      <select
                        value={settings[field.key] ?? field.options[0]?.value ?? ""}
                        onChange={(event) =>
                          setSettings((current) => ({ ...current, [field.key]: event.target.value }))
                        }
                        className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink"
                      >
                        {field.options.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
                {config.customSetting &&
                settings[config.customSetting.whenKey] === config.customSetting.whenValue ? (
                  <label className="mt-3 block text-[12px] text-ink-muted">
                    {config.customSetting.label}
                    <input
                      value={settings[config.customSetting.key] ?? ""}
                      onChange={(event) =>
                        setSettings((current) => ({
                          ...current,
                          [config.customSetting!.key]: event.target.value,
                        }))
                      }
                      placeholder={config.customSetting.placeholder}
                      className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px] text-ink outline-none placeholder:text-ink-dim focus:border-brand"
                    />
                  </label>
                ) : null}
                {settingNote ? (
                  <p className="mt-2 text-[11px] text-ink-muted">{settingNote}</p>
                ) : null}
                {tool === "seeding_article" ? (
                  <p className="mt-1 text-[11px] text-ink-dim">
                    上传产品图时会先解析画面信息，再结合文字生成文章
                  </p>
                ) : null}
              </div>
            ) : null}

            <Button type="submit" variant="brand" size="lg" className="mt-5 w-full" disabled={busy}>
              {busy ? (
                <>
                  <span className="mr-1.5 h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                  {isGeneration ? `生成中${progress ? ` ${progress}%` : "…"}` : "正在解析…"}
                </>
              ) : (
                `${isGeneration ? "开始生成" : "开始解析"}（消耗 ${cost} 点）`
              )}
            </Button>
          </form>

          {!uploadOnly ? (
          <div className="mt-4">
            <p className="text-[12px] font-medium text-ink-muted">示例</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {(config?.examples ?? [
                generation?.type === "video"
                  ? "镜头跟随一位通勤女生走进地铁，暖色调，电影感，突出手里的保温杯"
                  : "奶油风客厅，浅木色家具，午后阳光，生活方式摄影，3:4 构图",
              ]).map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => setInput(example)}
                  className="max-w-full truncate rounded-full bg-surface-muted px-3 py-1.5 text-left text-[11px] text-ink-muted transition hover:text-brand"
                >
                  {example}
                </button>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {(config?.hints ?? ["画面描述", "风格", "构图"]).map((hint) => (
                <span key={hint} className="rounded-full border border-hairline px-2.5 py-1 text-[10px] text-ink-dim">
                  {hint}
                </span>
              ))}
            </div>
          </div>
          ) : null}

          {user ? (
            <p className="mt-4 text-[11px] text-ink-dim">剩余点数：{user.points}</p>
          ) : null}
        </section>

        <aside className="hidden xl:block xl:sticky xl:top-20">
          <div className="rounded-[14px] border border-hairline bg-surface p-5">
            <div className="flex items-center justify-between">
              <p className="text-[13px] font-semibold text-ink-strong">结果</p>
              <span className="text-[11px] text-ink-dim">{cost} 点</span>
            </div>
            <div className="mt-4">{resultBody}</div>
          </div>
        </aside>
      </div>

      {!mobileOpen ? (
        <div className="fixed bottom-[80px] right-4 z-30 xl:hidden">
          <Button type="button" variant="brand" size="md" onClick={() => setMobileOpen(true)}>
            查看结果
          </Button>
        </div>
      ) : null}

      {mobileOpen ? (
        <div className="fixed inset-0 z-50 xl:hidden">
          <button
            type="button"
            aria-label="关闭结果"
            onClick={() => setMobileOpen(false)}
            className="absolute inset-0 bg-black/30"
          />
          <div className="absolute inset-x-0 bottom-0 max-h-[76vh] overflow-y-auto rounded-t-[16px] border-t border-hairline bg-surface p-5 shadow-pop">
            <div className="flex items-center justify-between">
              <p className="text-[14px] font-semibold text-ink-strong">结果</p>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="grid h-8 w-8 place-items-center rounded-full border border-hairline text-[13px] text-ink-muted"
              >
                ✕
              </button>
            </div>
            <div className="mt-4">{resultBody}</div>
          </div>
        </div>
      ) : null}
    </>
  );
}
