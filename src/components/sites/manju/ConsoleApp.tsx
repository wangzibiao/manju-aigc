"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  ArrowRight,
  ChevronRight,
  Clapperboard,
  History,
  Image as ImageIcon,
  ShoppingBag,
  Sparkles,
  Video,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { ConsoleShell } from "@/components/layout/console-shell";
import { Empty } from "@/components/ui/empty";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { PurchaseDialog } from "./PurchaseDialog";
import { RecordsPanel } from "./RecordsCenter";
import { ResultView } from "./ResultView";
import { useAuth, useSite } from "./providers";
import { consoleTemplates } from "./data";
import {
  assetUrl,
  comicCategories,
  createGeneration,
  errorMessage,
  formatPoints,
  formatTime,
  generationProviders,
  generationRecords,
  reverseRecords,
  reverseUpload,
  reverseUrl,
  waitForGenerationResult,
  waitForReverseResult,
  type ComicCategory,
  type GenerationProvider,
  type GenerationRecord,
  type ReverseTask,
} from "@/lib/api";
import {
  DEFAULT_IMAGE_ASPECT_RATIO,
  DEFAULT_VIDEO_ASPECT_RATIO,
  IMAGE_ASPECT_RATIOS,
  VIDEO_ASPECT_RATIOS,
} from "@/lib/aspect-ratios";
import { fetchPublishedTemplates, type PublicTemplate } from "@/lib/api/content-templates";
import { cn } from "@/lib/utils";

type MediaType = "video" | "image" | "audio" | "text";

const tabOperations: Record<string, string> = {
  通用剧本: "video_script_reverse",
  口播复刻: "talking_video_reverse",
  舞蹈动作: "dance_action_reverse",
  短剧反推: "drama_script_reverse",
  带货视频: "commerce_video_reverse",
};

type ReverseToolConfig = {
  title: string;
  desc: string;
  operation: string;
  mediaType: MediaType;
  tabs?: string[];
  checkbox?: string;
  placeholder: string;
  submit: string;
  upload?: string;
  uploadAccept?: string;
  hints: string[];
};

const reverseTools: Record<string, ReverseToolConfig> = {
  video_script_reverse: {
    title: "视频文案提取",
    desc: "粘贴链接、上传视频或输入文案，拆解文案与脚本",
    operation: "video_script_reverse",
    mediaType: "video",
    tabs: ["通用剧本", "口播复刻", "舞蹈动作", "短剧反推", "带货视频"],
    checkbox: "提取音频口播",
    placeholder: "粘贴视频链接，或直接输入文案内容",
    submit: "提取视频文案（消耗20点）",
    upload: "上传视频提取（消耗20点）",
    uploadAccept: "video/*",
    hints: ["脚本结构", "口播拆解", "镜头节奏"],
  },
  image_prompt: {
    title: "图片提示词反推",
    desc: "分析主题构图、风格光线与相似提示词",
    operation: "image_prompt",
    mediaType: "image",
    placeholder: "粘贴图片链接，或描述画面内容",
    submit: "生成图片提示词（消耗10点）",
    upload: "上传图片反推（消耗10点）",
    uploadAccept: "image/*",
    hints: ["主题构图", "风格光线", "相似提示词"],
  },
  video_prompt: {
    title: "视频提示词反推",
    desc: "拆解镜头语言、节奏、画风与分镜提示词",
    operation: "video_prompt",
    mediaType: "video",
    placeholder: "粘贴视频链接，或描述镜头内容",
    submit: "生成视频提示词（消耗10点）",
    upload: "上传视频反推（消耗10点）",
    uploadAccept: "video/*",
    hints: ["镜头语言", "节奏", "画风", "分镜提示词"],
  },
  audio_extract: {
    title: "音频转文案",
    desc: "上传音频后转成可编辑文案",
    operation: "audio_extract",
    mediaType: "audio",
    placeholder: "可粘贴音频链接，或直接上传音频文件",
    submit: "开始转写（消耗10点）",
    upload: "上传音频转文案（消耗10点）",
    uploadAccept: "audio/*",
    hints: ["口播文字", "分段", "重点标记"],
  },
  rewrite: {
    title: "文案改写",
    desc: "智能改写文案，优化表达",
    operation: "rewrite",
    mediaType: "text",
    placeholder: "粘贴需要改写的文案内容",
    submit: "改写文案（消耗5点）",
    hints: ["结构优化", "卖点强化", "表达润色"],
  },
  commerce_script: {
    title: "电商脚本",
    desc: "生成电商带货脚本",
    operation: "commerce_script",
    mediaType: "text",
    placeholder: "输入商品名称、卖点和目标人群",
    submit: "生成电商脚本（消耗10点）",
    hints: ["开场钩子", "卖点拆解", "行动引导"],
  },
};

function withCost(label: string, points: number): string {
  return label.replace(/消耗\s*\d+\s*点/, `消耗${points}点`);
}

type QuickEntryTone = "brand" | "ai" | "info";

const QUICK_ENTRY_TONES: Record<QuickEntryTone, string> = {
  brand: "bg-brand-soft text-brand-strong",
  ai: "bg-ai-soft text-ai",
  info: "bg-info-soft text-info",
};

const quickEntries: {
  key: string;
  title: string;
  desc: string;
  href: string;
  icon: LucideIcon;
  tone: QuickEntryTone;
}[] = [
  {
    key: "scenarios",
    title: "场景方案",
    desc: "选标准方案，填参数一键生成",
    href: "/console/scenarios",
    icon: Sparkles,
    tone: "brand",
  },
  {
    key: "products",
    title: "商品工作台",
    desc: "商品主图、详情页、图文包与批量生产",
    href: "/console/products",
    icon: ShoppingBag,
    tone: "info",
  },
  {
    key: "comic",
    title: "漫剧视频带货",
    desc: "选剧情模板，生成带货短视频",
    href: "/console/comic",
    icon: Clapperboard,
    tone: "brand",
  },
  {
    key: "canvas",
    title: "自由画布",
    desc: "节点式编排流程",
    href: "/projects",
    icon: Workflow,
    tone: "brand",
  },
  {
    key: "generate_image",
    title: "生成图片",
    desc: "文生图与参考图生成视觉素材",
    href: "/console/tools/generate_image",
    icon: ImageIcon,
    tone: "ai",
  },
  {
    key: "generate_video",
    title: "生成视频",
    desc: "文生视频与图生视频",
    href: "/console/tools/generate_video",
    icon: Video,
    tone: "info",
  },
];

const workbenchModules: { title: string; desc: string; icon: LucideIcon; tone: QuickEntryTone }[] = [
  { title: "场景方案", desc: "标准方案一键生成", icon: Sparkles, tone: "brand" },
  { title: "电商生产", desc: "主图 / 详情 / 图文包", icon: ShoppingBag, tone: "info" },
  { title: "漫剧与视频", desc: "漫剧 / 复刻 / 生成", icon: Clapperboard, tone: "ai" },
  { title: "自由画布", desc: "节点式编排流程", icon: Workflow, tone: "brand" },
];

const reverseOperationLabels: Record<string, string> = {
  video_script_reverse: "视频文案提取",
  talking_video_reverse: "口播复刻",
  dance_action_reverse: "舞蹈动作",
  drama_script_reverse: "短剧反推",
  commerce_video_reverse: "带货视频",
  link_extract: "链接解析",
  image_prompt: "图片提示词反推",
  image_extract: "图片解析",
  video_prompt: "视频提示词反推",
  video_extract: "视频解析",
  audio_extract: "音频转文案",
  rewrite: "文案改写",
  commerce_script: "电商脚本",
  seeding_article: "AI种草文章",
  file_extract: "文件解析",
  project_image_analysis: "图片分析",
};

type RecentRecord = {
  key: string;
  kind: "generation" | "reverse";
  media: "video" | "image" | "reverse";
  title: string;
  tag: string;
  status: string;
  time: number;
  href: string;
};

function recentStatusKey(state: string): "pending" | "success" | "failed" {
  if (state === "success" || state === "succeeded") return "success";
  if (state === "failed" || state === "error" || state === "expired") return "failed";
  return "pending";
}

function recentStatusLabel(state: string): string {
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

function recentStatusTone(state: string): string {
  const key = recentStatusKey(state);
  if (key === "success") return "bg-success-soft text-success";
  if (key === "failed") return "bg-danger-soft text-danger";
  return "bg-warning-soft text-warning";
}

function WorkbenchArt() {
  return (
    <div className="hidden w-[350px] shrink-0 grid-cols-2 gap-3 lg:grid">
      {workbenchModules.map((item) => {
        const Icon = item.icon;
        return (
          <div
            key={item.title}
            className="rounded-[14px] border border-hairline bg-surface/85 p-4 shadow-[0_12px_30px_rgba(15,23,42,0.06)] backdrop-blur"
          >
            <span
              className={cn(
                "flex h-9 w-9 items-center justify-center rounded-[10px]",
                QUICK_ENTRY_TONES[item.tone],
              )}
            >
              <Icon className="h-4 w-4" />
            </span>
            <p className="mt-3 text-[13px] font-semibold text-ink-strong">{item.title}</p>
            <p className="mt-1 text-[11px] leading-5 text-ink-dim">{item.desc}</p>
          </div>
        );
      })}
    </div>
  );
}

function HomeMain() {
  const { user, ready, openLogin } = useAuth();
  const [records, setRecords] = useState<GenerationRecord[]>([]);
  const [reverseItems, setReverseItems] = useState<ReverseTask[]>([]);
  const [categories, setCategories] = useState<ComicCategory[]>([]);
  const [curatedTemplates, setCuratedTemplates] = useState<PublicTemplate[]>([]);
  const [templatesState, setTemplatesState] = useState<"loading" | "ready" | "error">("loading");
  const [templatesError, setTemplatesError] = useState("");
  const [recordsState, setRecordsState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [recordsError, setRecordsError] = useState("");
  const [purchaseOpen, setPurchaseOpen] = useState(false);

  const fetchTemplates = useCallback(async () => {
    try {
      const [categoryList, published] = await Promise.all([
        comicCategories(),
        fetchPublishedTemplates().catch(() => [] as PublicTemplate[]),
      ]);
      setCategories(categoryList);
      setCuratedTemplates(published);
      setTemplatesError("");
      setTemplatesState("ready");
    } catch (fetchError) {
      setTemplatesError(errorMessage(fetchError));
      setTemplatesState("error");
    }
  }, []);

  const fetchRecords = useCallback(async () => {
    try {
      const [data, reverseData] = await Promise.all([
        generationRecords(1, 50),
        reverseRecords(1, 8).catch(() => null),
      ]);
      setRecords(data.list);
      setReverseItems(reverseData?.list ?? []);
      setRecordsError("");
      setRecordsState("ready");
    } catch (fetchError) {
      setRecords([]);
      setReverseItems([]);
      setRecordsError(errorMessage(fetchError));
      setRecordsState("error");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 首屏加载模板
    void fetchTemplates();
  }, [fetchTemplates]);

  useEffect(() => {
    if (!ready || !user) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 登录后加载创作概况
    void fetchRecords();
  }, [ready, user, fetchRecords]);

  const statsLoading = Boolean(user) && (recordsState === "loading" || recordsState === "idle");

  const stats = useMemo(() => {
    const source = user ? records : [];
    const running = source.filter((item) => ["pending", "processing", "queued"].includes(item.state)).length;
    const done = source.filter((item) => ["succeeded", "success"].includes(item.state)).length;
    const failed = source.filter((item) => ["error", "failed"].includes(item.state)).length;
    return [
      { glyph: "◴", label: "生成中", value: String(running), color: "#f59e0b" },
      { glyph: "✓", label: "已完成", value: String(done), color: "#12b76a" },
      { glyph: "×", label: "失败", value: String(failed), color: "#ef4444" },
      { glyph: "●", label: "剩余点数", value: user ? formatPoints(user.points) : "-", color: "#3b82f6" },
    ];
  }, [records, user]);

  const templates = useMemo(() => {
    const curated = curatedTemplates.map((item) => ({
      key: `curated-${item.id}`,
      title: item.title,
      count: "剧情模板",
      href: `/console/comic/${item.remoteProjectId}`,
      image: assetUrl(item.coverUrl) || consoleTemplates[0].image,
    }));
    const styles = categories.map((category, index) => ({
      key: `category-${category.id}`,
      title: category.name,
      count: `${category.project_count} 个剧本`,
      href: `/console/comic?category=${category.id}`,
      image: assetUrl(category.cover_url) || consoleTemplates[index % consoleTemplates.length].image,
    }));
    return [...curated, ...styles];
  }, [curatedTemplates, categories]);

  const recentRecords = useMemo<RecentRecord[]>(() => {
    if (!user) return [];
    const generations: RecentRecord[] = records.slice(0, 12).map((item) => {
      const prompt = item.prompt?.trim();
      return {
        key: `generation-${item.id}`,
        kind: "generation",
        media: item.type === "video" ? "video" : "image",
        title: prompt || (item.type === "video" ? "视频生成任务" : "图片生成任务"),
        tag: item.type === "video" ? "视频生成" : "图片生成",
        status: item.state,
        time: item.create_time,
        href: `/console/records/generation/${item.id}`,
      };
    });
    const reverses: RecentRecord[] = reverseItems.map((item) => {
      const title = item.prompt?.trim() || item.source_url || item.source_file || "内容反推任务";
      return {
        key: `reverse-${item.id}`,
        kind: "reverse",
        media: "reverse",
        title,
        tag: reverseOperationLabels[item.operation] || "内容反推",
        status: item.status,
        time: item.create_time,
        href: item.operation
          ? `/console/records?operation=${encodeURIComponent(item.operation)}`
          : "/console/records",
      };
    });
    return [...generations, ...reverses]
      .sort((a, b) => (b.time || 0) - (a.time || 0))
      .slice(0, 6);
  }, [records, reverseItems, user]);

  return (
    <>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="order-1 min-w-0 space-y-6 xl:col-start-1 xl:row-start-1">
          <section className="console-hero flex items-center justify-between gap-8 overflow-hidden rounded-[16px] border border-brand/30 px-6 py-8 md:px-9 md:py-10">
            <div className="min-w-0">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-brand/20 bg-brand-soft px-3 py-1 text-[11px] font-medium text-brand-strong">
                <Sparkles className="h-3.5 w-3.5" />
                创作工作台
              </span>
              <h1 className="mt-4 text-[28px] font-bold leading-[1.32] tracking-tight text-ink-strong md:text-[32px] 2xl:text-[36px]">
                一站式 <span className="text-brand-strong">AI 创作工作台</span>
              </h1>
              <p className="mt-3 max-w-[560px] text-[13px] leading-6 text-ink-muted">
                从场景方案到电商生产、漫剧视频、图片与视频生成，也可以进入自由画布自定义流程。
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <Link
                  href="/console/scenarios"
                  className="console-primary inline-flex h-10 items-center rounded-[8px] px-6 text-[13px] font-medium text-white shadow-[0_10px_24px_rgba(251,90,20,0.28)]"
                >
                  开始创作
                </Link>
                <Link
                  href="/console/records"
                  className="inline-flex h-10 items-center rounded-[8px] border border-brand/30 bg-surface px-5 text-[13px] text-ink"
                >
                  查看创作记录
                </Link>
              </div>
            </div>
            <WorkbenchArt />
          </section>

          <section>
            <div>
              <h2 className="text-[17px] font-semibold text-ink-strong">快捷入口</h2>
              <p className="mt-1 text-[12px] text-ink-dim">选择常用创作方式，直接进入对应工作台</p>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {quickEntries.map((entry) => {
                const Icon = entry.icon;
                return (
                  <Link
                    key={entry.key}
                    href={entry.href}
                    className="group flex items-start gap-3 rounded-[14px] border border-hairline bg-surface p-4 transition hover:-translate-y-0.5 hover:border-brand/40 hover:shadow-[0_12px_28px_rgba(15,23,42,0.07)]"
                  >
                    <span
                      className={cn(
                        "flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px]",
                        QUICK_ENTRY_TONES[entry.tone],
                      )}
                    >
                      <Icon className="h-[18px] w-[18px]" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <strong className="truncate text-[14px] font-semibold text-ink-strong">
                          {entry.title}
                        </strong>
                        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-ink-dim transition group-hover:translate-x-0.5 group-hover:text-brand-strong" />
                      </span>
                      <span className="mt-1 block text-[12px] leading-5 text-ink-dim">{entry.desc}</span>
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>

          <section className="rounded-[14px] border border-hairline bg-surface p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-[16px] font-semibold text-ink-strong">最近记录</h2>
              <Link href="/console/records" className="text-[12px] text-ink-muted transition hover:text-ink">
                查看全部 ›
              </Link>
            </div>
            {!ready ? (
              <div className="mt-4 space-y-2.5">
                {[0, 1, 2].map((item) => (
                  <Skeleton key={item} className="h-[62px] w-full rounded-[10px]" />
                ))}
              </div>
            ) : !user ? (
              <Empty
                className="mt-4 py-8"
                icon={<History className="h-5 w-5" />}
                title="登录后查看最近记录"
                description="生成与反推任务会保存在你的账号下，方便随时回看与下载。"
                action={
                  <button
                    type="button"
                    onClick={() => openLogin()}
                    className="inline-flex h-9 items-center rounded-[8px] bg-brand-soft px-4 text-[12px] font-medium text-brand-strong"
                  >
                    登录 / 注册
                  </button>
                }
              />
            ) : recordsState === "error" ? (
              <div className="mt-4 flex items-center justify-between gap-3 rounded-[10px] border border-danger/20 bg-danger-soft px-4 py-3 text-[12px] text-danger">
                <span className="min-w-0 truncate" title={recordsError}>
                  最近记录加载失败
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setRecordsState("loading");
                    void fetchRecords();
                  }}
                  className="shrink-0 font-medium underline"
                >
                  重试
                </button>
              </div>
            ) : recordsState !== "ready" ? (
              <div className="mt-4 space-y-2.5">
                {[0, 1, 2].map((item) => (
                  <Skeleton key={item} className="h-[62px] w-full rounded-[10px]" />
                ))}
              </div>
            ) : recentRecords.length === 0 ? (
              <Empty
                className="mt-4 py-8"
                icon={<History className="h-5 w-5" />}
                title="还没有创作记录"
                description="从上方快捷入口开始一次创作，任务记录会出现在这里。"
                action={
                  <Link href="/console/scenarios" className="text-[13px] font-medium text-brand-strong">
                    去场景方案
                  </Link>
                }
              />
            ) : (
              <div className="mt-4 space-y-2.5">
                {recentRecords.map((item) => {
                  const Icon =
                    item.media === "video" ? Video : item.media === "image" ? ImageIcon : Sparkles;
                  return (
                    <Link
                      key={item.key}
                      href={item.href}
                      className="group flex items-center gap-3 rounded-[10px] border border-hairline px-4 py-3 transition hover:border-brand/40 hover:bg-surface-muted"
                    >
                      <span
                        className={cn(
                          "flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]",
                          item.kind === "generation" ? "bg-ai-soft text-ai" : "bg-info-soft text-info",
                        )}
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-ink-strong">
                          {item.title}
                        </span>
                        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-dim">
                          <span className="rounded-full bg-surface-muted px-2 py-0.5 text-ink-muted">
                            {item.tag}
                          </span>
                          <span className={cn("rounded-full px-2 py-0.5", recentStatusTone(item.status))}>
                            {recentStatusLabel(item.status)}
                          </span>
                          <span className="whitespace-nowrap" title={formatTime(item.time)}>
                            {formatTime(item.time).slice(5)}
                          </span>
                        </span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-ink-dim transition group-hover:text-brand-strong" />
                    </Link>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        <aside className="order-2 min-w-0 xl:col-start-2 xl:row-start-1">
          <section className="rounded-[14px] border border-hairline bg-surface p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-[16px] font-semibold text-ink-strong">今日创作概况</h2>
              <Link href="/console/records" className="text-[12px] text-ink-muted transition hover:text-ink">
                全部记录 ›
              </Link>
            </div>
            <div className="mt-4 divide-y divide-hairline">
              {stats.map((stat) => (
                <div key={stat.label} className="flex items-center justify-between py-3.5">
                  <div className="flex items-center gap-3">
                    <span
                      className="flex h-8 w-8 items-center justify-center rounded-[9px] text-[13px]"
                      style={{ backgroundColor: `${stat.color}14`, color: stat.color }}
                    >
                      {stat.glyph}
                    </span>
                    <span className="text-[13px] text-ink">{stat.label}</span>
                  </div>
                  {statsLoading && stat.label !== "剩余点数" ? (
                    <Skeleton className="h-4 w-8" />
                  ) : (
                    <strong className="text-[14px]" style={{ color: stat.color }}>
                      {stat.value}
                    </strong>
                  )}
                </div>
              ))}
            </div>
            {user && recordsState === "error" ? (
              <div className="mt-3 flex items-center justify-between gap-3 rounded-[8px] bg-danger-soft px-3 py-2 text-[11px] text-danger">
                <span className="min-w-0 truncate" title={recordsError}>
                  创作概况加载失败
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setRecordsState("loading");
                    void fetchRecords();
                  }}
                  className="shrink-0 font-medium underline"
                >
                  重试
                </button>
              </div>
            ) : null}
            {!user ? (
              <p className="mt-3 text-[11px] text-ink-dim">登录后可查看你自己的创作概况</p>
            ) : null}
            {user && recordsState === "ready" && records.length === 0 ? (
              <p className="mt-3 text-[11px] text-ink-dim">
                还没有生成记录，
                <Link href="/console/scenarios" className="text-brand">
                  去创作一条
                </Link>
              </p>
            ) : null}
            <button
              type="button"
              onClick={() => setPurchaseOpen(true)}
              className="mt-4 h-10 w-full rounded-[8px] border border-brand/30 bg-brand-soft text-[13px] font-medium text-brand"
            >
              购买点数
            </button>
          </section>
        </aside>

        <section className="order-3 min-w-0 rounded-[14px] border border-hairline bg-surface p-6 xl:col-start-1 xl:row-start-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h2 className="text-[16px] font-semibold text-ink-strong">热门漫剧模板</h2>
              <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-medium text-brand-strong">
                推荐
              </span>
            </div>
            <Link href="/console/comic" className="text-[12px] text-ink-muted transition hover:text-ink">
              查看全部 ›
            </Link>
          </div>
          {templatesState === "loading" ? (
            <div className="mt-5 flex gap-4 overflow-hidden">
              {Array.from({ length: 5 }).map((_, index) => (
                <div key={index} className="w-[148px] shrink-0">
                  <Skeleton className="h-[176px] w-full rounded-[10px]" />
                  <Skeleton className="mt-3 h-3.5 w-24" />
                  <Skeleton className="mt-2 h-3 w-16" />
                </div>
              ))}
            </div>
          ) : templatesState === "error" ? (
            <ErrorState
              className="mt-5"
              title="模板加载失败"
              description={templatesError}
              onRetry={() => {
                setTemplatesState("loading");
                void fetchTemplates();
              }}
            />
          ) : templates.length === 0 ? (
            <Empty
              className="mt-5"
              title="暂无上架模板"
              description="运营还没有发布漫剧模板，可以先进入漫剧视频带货创作。"
              action={
                <Link href="/console/comic" className="text-[13px] font-medium text-brand-strong">
                  去漫剧创作
                </Link>
              }
            />
          ) : (
            <div className="hide-scrollbar mt-5 flex gap-4 overflow-x-auto pb-1">
              {templates.map((template) => (
                <Link key={template.key} href={template.href} className="w-[148px] shrink-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={template.image}
                    alt={template.title}
                    className="h-[176px] w-full rounded-[10px] object-cover"
                  />
                  <p className="mt-2.5 truncate text-[13px] font-medium text-ink-strong">{template.title}</p>
                  <p className="mt-1 flex items-center justify-between text-[11px] text-ink-dim">
                    <span>{template.count}</span>
                    <span>选择 ›</span>
                  </p>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>
      <PurchaseDialog open={purchaseOpen} onClose={() => setPurchaseOpen(false)} />
    </>
  );
}

function ReverseToolPanel({ tool }: { tool: string }) {
  const config = reverseTools[tool];
  const { costOf } = useSite();
  const { requireLogin, refreshUser } = useAuth();
  const [value, setValue] = useState("");
  const [tab, setTab] = useState(0);
  const [extractAudio, setExtractAudio] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [task, setTask] = useState<ReverseTask | null>(null);
  const [message, setMessage] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const controllerRef = useRef<AbortController | null>(null);

  if (!config) return null;

  const operation = config.tabs?.[tab] ? tabOperations[config.tabs[tab]] ?? config.operation : config.operation;

  async function run() {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(true);
    setTask(null);
    setMessage("");
    try {
      const submitted = file
        ? await reverseUpload({
            file,
            operation,
            mediaType: config.mediaType,
            content: value.trim(),
            extractAudio,
          })
        : await reverseUrl({
            url: /^https?:\/\//i.test(value.trim()) ? value.trim() : "",
            content: value.trim(),
            operation,
            mediaType: config.mediaType,
            extractAudio,
          });
      const result = await waitForReverseResult(submitted.task_id, { signal: controller.signal });
      setTask(result);
      void refreshUser();
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setMessage(errorMessage(error));
    } finally {
      if (controllerRef.current === controller) {
        setBusy(false);
        controllerRef.current = null;
      }
    }
  }

  function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!value.trim() && !file) {
      setMessage("请输入链接、文案内容或选择文件");
      return;
    }
    if (!requireLogin(() => void run())) return;
    void run();
  }

  function handleFile(event: ChangeEvent<HTMLInputElement>) {
    setFile(event.target.files?.[0] ?? null);
  }

  return (
    <section className="rounded-[14px] border border-hairline bg-surface p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-ink-strong">{config.title}</h1>
          <p className="mt-1 text-[13px] text-ink-muted">{config.desc}</p>
        </div>
        <Link href="/console/" className="text-[12px] text-brand">
          返回工作台
        </Link>
      </div>

      {config.tabs ? (
        <div className="mt-5 flex flex-wrap gap-2">
          {config.tabs.map((item, i) => (
            <button
              key={item}
              type="button"
              onClick={() => setTab(i)}
              className={`rounded-[8px] px-3.5 py-1.5 text-[12px] ${
                i === tab ? "bg-brand-soft text-brand" : "bg-surface-muted text-ink-muted"
              }`}
            >
              {item}
            </button>
          ))}
        </div>
      ) : null}

      <form onSubmit={submit}>
        <div className="mt-5">
          <label className="text-[12px] font-medium text-ink-muted">内容输入</label>
          <textarea
            rows={6}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={config.placeholder}
            className="mt-2 w-full resize-none rounded-[10px] border border-hairline bg-surface-muted px-3.5 py-3 text-[13px] text-ink-strong outline-none placeholder:text-ink-dim focus:border-brand"
          />
        </div>

        {config.checkbox ? (
          <label className="mt-3 flex items-center gap-2 text-[12px] text-ink-muted">
            <input
              type="checkbox"
              checked={extractAudio}
              onChange={(event) => setExtractAudio(event.target.checked)}
              className="h-3.5 w-3.5 accent-[#f97316]"
            />
            {config.checkbox}
          </label>
        ) : null}

        <button
          type="submit"
          disabled={busy}
          className="console-primary mt-4 h-11 w-full rounded-[9px] text-[14px] font-medium text-white shadow-[0_10px_22px_rgba(251,90,20,0.24)] disabled:opacity-60"
        >
          {busy ? "正在解析…" : withCost(config.submit, costOf(operation, 10))}
        </button>
      </form>

      {config.upload ? (
        <div className="mt-4 rounded-[10px] border border-dashed border-hairline bg-surface-muted p-5 text-center">
          <p className="text-[12px] text-ink-muted">
            {file ? `已选择：${file.name}` : "链接解析失败时可上传本地文件"}
          </p>
          <input ref={fileRef} type="file" accept={config.uploadAccept} onChange={handleFile} className="hidden" />
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="h-9 rounded-[8px] border border-hairline bg-surface px-4 text-[12px] text-ink"
            >
              {withCost(config.upload, costOf(operation, 10))}
            </button>
            {file ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => submit()}
                className="h-9 rounded-[8px] bg-brand px-4 text-[12px] text-white disabled:opacity-60"
              >
                上传并解析
              </button>
            ) : null}
            {file ? (
              <button
                type="button"
                onClick={() => {
                  setFile(null);
                  if (fileRef.current) fileRef.current.value = "";
                }}
                className="h-9 rounded-[8px] border border-hairline bg-surface px-4 text-[12px] text-ink-muted"
              >
                取消文件
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        {config.hints.map((hint) => (
          <span key={hint} className="rounded-full bg-surface-muted px-3 py-1 text-[11px] text-ink-muted">
            {hint}
          </span>
        ))}
      </div>

      {message ? (
        <p className="mt-5 rounded-[10px] border border-danger/30 bg-danger-soft px-4 py-3 text-[12px] text-danger">
          {message}
        </p>
      ) : null}

      <div className="mt-5">
        {busy ? (
          <div className="rounded-[10px] border border-dashed border-hairline bg-surface-muted px-4 py-14 text-center">
            <span className="mx-auto block h-9 w-9 animate-spin rounded-full border-2 border-brand/30 border-t-[#f97316]" />
            <p className="mt-3 text-[12px] text-ink-dim">任务已提交，正在解析…</p>
          </div>
        ) : task ? (
          <ResultView
            prompt={task.prompt}
            negativePrompt={task.negative_prompt}
            analysis={task.analysis}
            promptLabel={task.operation === "audio_extract" ? "音频转写" : undefined}
          />
        ) : (
          <div className="rounded-[10px] border border-dashed border-hairline bg-surface-muted px-4 py-10 text-center text-[12px] text-ink-dim">
            提交内容后，结构化结果会展示在这里。
          </div>
        )}
      </div>
    </section>
  );
}

function GenerationPanel({ type }: { type: "video" | "image" }) {
  const { costOf } = useSite();
  const { user, requireLogin, refreshUser } = useAuth();
  const [prompt, setPrompt] = useState("");
  const [aspect, setAspect] = useState<string>(
    type === "video" ? DEFAULT_VIDEO_ASPECT_RATIO : DEFAULT_IMAGE_ASPECT_RATIO,
  );
  const [duration, setDuration] = useState(10);
  const [resolution, setResolution] = useState(type === "video" ? "720p" : "4k");
  const [providers, setProviders] = useState<GenerationProvider[]>([]);
  const [provider, setProvider] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [assets, setAssets] = useState<GenerationRecord["assets"]>([]);
  const [progress, setProgress] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const controllerRef = useRef<AbortController | null>(null);

  const userId = user?.id;
  useEffect(() => {
    if (type !== "video" || !userId) return;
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
  }, [type, userId]);

  async function run() {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(true);
    setMessage("");
    setAssets([]);
    setProgress(0);
    try {
      const record = await createGeneration({
        type,
        prompt: prompt.trim(),
        aspectRatio: aspect,
        duration,
        resolution,
        provider: type === "video" ? provider : undefined,
        file,
      });
      setProgress(record.progress ?? 0);
      void refreshUser();
      if (!record.provider_task_id) {
        throw new Error("生成任务已创建，请稍后在生成记录中查看结果");
      }
      const status = await waitForGenerationResult(type, record.provider_task_id, { signal: controller.signal });
      setAssets(status.assets ?? []);
      setMessage("生成完成");
      void refreshUser();
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setMessage(errorMessage(error));
    } finally {
      if (controllerRef.current === controller) {
        setBusy(false);
        controllerRef.current = null;
      }
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!prompt.trim()) {
      setMessage("请输入生成描述");
      return;
    }
    if (!requireLogin(() => void run())) return;
    void run();
  }

  const scene = type === "video" ? "video_generate" : "image_generate";

  return (
    <section className="rounded-[14px] border border-hairline bg-surface p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-ink-strong">{type === "video" ? "生成视频" : "生成图片"}</h1>
          <p className="mt-1 text-[13px] text-ink-muted">
            {type === "video" ? "根据描述生成带货视频" : "根据描述生成图片"}
          </p>
        </div>
        <Link href="/console/" className="text-[12px] text-brand">
          返回工作台
        </Link>
      </div>

      <form onSubmit={submit}>
        <div className="mt-5">
          <label className="text-[12px] font-medium text-ink-muted">生成描述</label>
          <textarea
            rows={6}
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder={
              type === "video"
                ? "描述画面、人物、场景和镜头节奏"
                : "描述主体、风格、构图和光影"
            }
            className="mt-2 w-full resize-none rounded-[10px] border border-hairline bg-surface-muted px-3.5 py-3 text-[13px] text-ink-strong outline-none placeholder:text-ink-dim focus:border-brand"
          />
        </div>

        {type === "video" && providers.length ? (
          <label className="mt-4 block text-[12px] text-ink-muted">
            生成服务商
            <select
              value={provider}
              onChange={(event) => setProvider(event.target.value)}
              className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px]"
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

        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <label className="text-[12px] text-ink-muted">
            画面比例
            <select
              value={aspect}
              onChange={(event) => setAspect(event.target.value)}
              className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px]"
            >
              {(type === "video" ? VIDEO_ASPECT_RATIOS : IMAGE_ASPECT_RATIOS).map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
          {type === "video" ? (
            <label className="text-[12px] text-ink-muted">
              时长
              <select
                value={duration}
                onChange={(event) => setDuration(Number(event.target.value))}
                className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px]"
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
              className="mt-1.5 h-9 w-full rounded-[8px] border border-hairline bg-surface px-2 text-[12px]"
            >
              {(type === "video" ? ["480p", "720p", "1080p"] : ["1k", "2k", "4k"]).map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-4 rounded-[10px] border border-dashed border-hairline bg-surface-muted p-4 text-center">
          <p className="text-[12px] text-ink-muted">
            {file ? `参考素材：${file.name}` : "可选上传参考图片"}
          </p>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="mt-2 h-9 rounded-[8px] border border-hairline bg-surface px-4 text-[12px] text-ink"
          >
            选择参考图片
          </button>
        </div>

        <button
          type="submit"
          disabled={busy}
          className="console-primary mt-4 h-11 w-full rounded-[9px] text-[14px] font-medium text-white shadow-[0_10px_22px_rgba(251,90,20,0.24)] disabled:opacity-60"
        >
          {busy ? `生成中${progress ? ` ${progress}%` : "…"}` : `开始生成（基础消耗 ${costOf(scene, type === "video" ? 10 : 8, resolution)} 点）`}
        </button>
      </form>

      {message ? (
        <p
          className={`mt-5 rounded-[10px] border px-4 py-3 text-[12px] ${
            message === "生成完成"
              ? "border-success/30 bg-success-soft text-success"
              : "border-danger/30 bg-danger-soft text-danger"
          }`}
        >
          {message}
        </p>
      ) : null}

      <div className="mt-5">
        {assets.length ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {assets.map((asset, index) => (
              <div key={`${asset.url}-${index}`} className="overflow-hidden rounded-[10px] border border-hairline">
                {type === "video" ? (
                  <video src={assetUrl(asset.url)} controls className="h-56 w-full bg-black object-contain" />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={assetUrl(asset.url)} alt={`生成结果 ${index + 1}`} className="h-56 w-full object-cover" />
                )}
                <a
                  href={assetUrl(asset.url)}
                  target="_blank"
                  rel="noreferrer"
                  className="block border-t border-hairline px-4 py-2 text-center text-[12px] text-brand"
                >
                  打开素材
                </a>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-[10px] border border-dashed border-hairline bg-surface-muted px-4 py-10 text-center text-[12px] text-ink-dim">
            生成结果会展示在这里，也可在生成记录中查看。
          </div>
        )}
      </div>
    </section>
  );
}

function ToolPanel({ tool, tab }: { tool: string; tab?: string }) {
  if (tool === "records") return <RecordsPanel initialTab={tab} />;
  if (tool === "generate_video") return <GenerationPanel type="video" />;
  if (tool === "generate_image") return <GenerationPanel type="image" />;
  if (reverseTools[tool]) return <ReverseToolPanel tool={tool} />;
  return <RecordsPanel />;
}

export function ConsoleApp({
  tool,
  tab,
}: {
  tool?: string;
  tab?: string;
}) {
  const isTool = Boolean(tool);

  return (
    <ConsoleShell tool={tool} tab={tab}>
      {isTool ? <ToolPanel tool={tool ?? ""} tab={tab} /> : <HomeMain />}
    </ConsoleShell>
  );
}
