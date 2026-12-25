"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { Empty } from "@/components/ui/empty";
import { useToast } from "@/components/ui/toast";
import { assetUrl } from "@/lib/api";
import { cn } from "@/lib/utils";

export type HomeFeedKind = "comic" | "video" | "image";

export type HomeFeedItem = {
  id: string;
  kind: HomeFeedKind;
  title: string;
  category: string;
  cover: string;
  media?: string;
  author?: string;
  description?: string;
  prompt: string;
  tags: string[];
  usageCount?: number;
  source: "editorial" | "submission" | "comic";
  comicProjectId?: number;
};

const KIND_META: Record<HomeFeedKind, { label: string; short: string; cta: string; modalCta: string }> = {
  comic: {
    label: "漫剧带货案例",
    short: "漫剧带货",
    cta: "做同款漫剧",
    modalCta: "进入漫剧带货向导",
  },
  video: {
    label: "视频提示词/灵感",
    short: "视频",
    cta: "生成视频",
    modalCta: "用这条提示词生成视频",
  },
  image: {
    label: "图片提示词/灵感",
    short: "图片",
    cta: "生成图片",
    modalCta: "用这条提示词生成图片",
  },
};

const KIND_FILTERS: { key: HomeFeedKind | "all"; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "comic", label: "漫剧带货案例" },
  { key: "video", label: "视频提示词" },
  { key: "image", label: "图片提示词" },
];

function resolveCover(url: string): string {
  if (!url) return "";
  if (url.startsWith("/sites/")) return url;
  return assetUrl(url);
}

export function contentTarget(item: Pick<HomeFeedItem, "kind" | "comicProjectId" | "prompt">): string {
  if (item.kind === "comic") {
    return item.comicProjectId ? `/console/comic/${item.comicProjectId}` : "/console/comic";
  }
  const tool = item.kind === "video" ? "generate_video" : "generate_image";
  const query = item.prompt.trim() ? `?prompt=${encodeURIComponent(item.prompt.trim())}` : "";
  return `/console/tools/${tool}${query}`;
}

export function HomeContentFeed({ items }: { items: HomeFeedItem[] }) {
  const router = useRouter();
  const { toast } = useToast();
  const [keyword, setKeyword] = useState("");
  const [kind, setKind] = useState<HomeFeedKind | "all">("all");
  const [category, setCategory] = useState("全部");
  const [active, setActive] = useState<HomeFeedItem | null>(null);

  const categories = useMemo(() => {
    const result: string[] = ["全部"];
    for (const item of items) {
      if (kind !== "all" && item.kind !== kind) continue;
      if (item.category && !result.includes(item.category)) result.push(item.category);
    }
    return result;
  }, [items, kind]);

  const filtered = useMemo(() => {
    const query = keyword.trim().toLowerCase();
    return items.filter((item) => {
      if (kind !== "all" && item.kind !== kind) return false;
      if (category !== "全部" && item.category !== category) return false;
      if (!query) return true;
      const haystack = [item.title, item.description ?? "", item.author ?? "", item.tags.join(" "), item.prompt, item.category]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [items, keyword, kind, category]);

  useEffect(() => {
    if (!active) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setActive(null);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active]);

  function go(item: HomeFeedItem) {
    router.push(contentTarget(item));
  }

  async function copyPrompt(prompt: string, label = "提示词") {
    try {
      await navigator.clipboard.writeText(prompt);
      toast({ tone: "success", title: `${label}已复制` });
    } catch {
      toast({ tone: "error", title: "复制失败", description: "浏览器未授权剪贴板，请手动选择复制。" });
    }
  }

  function resetFilters() {
    setKeyword("");
    setKind("all");
    setCategory("全部");
  }

  return (
    <div>
      <section className="mx-auto w-full max-w-[1320px] px-4 sm:px-5">
        <div className="rounded-[var(--site-radius,16px)] border border-hairline bg-surface p-4 shadow-card sm:p-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <label className="flex h-10 w-full items-center gap-2 rounded-[10px] border border-hairline bg-surface-muted px-3.5 lg:max-w-[420px]">
              <span aria-hidden className="text-[14px] text-ink-dim">
                ⌕
              </span>
              <input
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder="搜索标题、分类、作者或标签"
                className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-dim"
              />
              {keyword ? (
                <button
                  type="button"
                  onClick={() => setKeyword("")}
                  aria-label="清空搜索"
                  className="text-[13px] text-ink-dim transition hover:text-ink"
                >
                  ×
                </button>
              ) : null}
            </label>
            <p className="text-[12px] text-ink-muted lg:text-right">
              共 <strong className="text-[14px] font-semibold text-ink-strong">{filtered.length}</strong> 条内容
              <span className="ml-2 text-ink-dim">点击卡片查看详情</span>
            </p>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            {KIND_FILTERS.map((option) => {
              const count =
                option.key === "all"
                  ? items.length
                  : items.filter((item) => item.kind === option.key).length;
              const isActive = option.key === kind;
              return (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => {
                    setKind(option.key);
                    setCategory("全部");
                  }}
                  aria-pressed={isActive}
                  className={cn(
                    "shrink-0 rounded-full border px-3.5 py-1.5 text-[12px] transition",
                    isActive
                      ? "border-brand bg-brand-soft font-medium text-brand-strong"
                      : "border-hairline bg-surface text-ink-muted hover:border-brand/40 hover:text-ink-strong",
                  )}
                >
                  {option.label}
                  <span className="ml-1 text-[11px] opacity-70">{count}</span>
                </button>
              );
            })}
          </div>

          <div className="hide-scrollbar mt-2.5 flex gap-2 overflow-x-auto pb-0.5">
            {categories.map((item) => {
              const activeCategory = item === category;
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => setCategory(item)}
                  aria-pressed={activeCategory}
                  className={cn(
                    "shrink-0 rounded-full border px-3.5 py-1.5 text-[12px] transition",
                    activeCategory
                      ? "border-brand bg-brand-soft font-medium text-brand-strong"
                      : "border-hairline bg-surface text-ink-muted hover:border-brand/40 hover:text-ink-strong",
                  )}
                >
                  {item}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <section className="mx-auto w-full max-w-[1320px] px-4 pb-16 pt-5 sm:px-5">
        {filtered.length === 0 ? (
          <Empty
            title="没有找到匹配的内容"
            description="换个关键词或分类试试，也可以清空筛选查看全部内容。"
            action={
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex h-9 items-center rounded-lg border border-hairline bg-surface px-4 text-[12px] text-ink-muted transition hover:border-brand/40 hover:text-ink-strong"
              >
                清空筛选
              </button>
            }
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filtered.map((item) => {
              const meta = KIND_META[item.kind];
              return (
                <article
                  key={item.id}
                  className="group flex flex-col overflow-hidden rounded-[var(--site-radius,14px)] border border-hairline bg-surface transition hover:border-brand/40 hover:shadow-card"
                >
                  <button type="button" onClick={() => setActive(item)} className="block w-full text-left">
                    <div className="relative aspect-[4/3] overflow-hidden bg-surface-sunken">
                      {item.cover ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={resolveCover(item.cover)}
                          alt={item.title}
                          loading="lazy"
                          className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                        />
                      ) : item.kind === "video" && item.media ? (
                        <video
                          src={resolveCover(item.media)}
                          muted
                          playsInline
                          preload="metadata"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-brand-soft text-[30px] text-brand">
                          ▣
                        </div>
                      )}
                      <span className="absolute left-3 top-3 rounded-full bg-[#0b1220]/70 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur">
                        {meta.short}
                      </span>
                      {item.source === "submission" ? (
                        <span className="absolute right-3 top-3 rounded-full bg-brand px-2 py-0.5 text-[10px] font-medium text-white">
                          用户投稿
                        </span>
                      ) : null}
                    </div>
                    <div className="px-4 pt-3.5">
                      <div className="flex items-center gap-2 text-[11px] text-ink-dim">
                        <span className="text-brand-strong">{item.category}</span>
                        {item.author ? <span className="truncate">· {item.author}</span> : null}
                      </div>
                      <h2 className="mt-1.5 line-clamp-2 text-[14px] font-semibold leading-5 text-ink-strong">
                        {item.title}
                      </h2>
                      {item.description ? (
                        <p className="mt-1.5 line-clamp-2 text-[12px] leading-5 text-ink-muted">{item.description}</p>
                      ) : null}
                    </div>
                  </button>

                  <div className="mt-auto flex items-center justify-between gap-2 border-t border-hairline px-4 py-2.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] text-ink-dim">
                      {item.tags.slice(0, 2).map((tag) => (
                        <span key={tag} className="rounded-full bg-surface-muted px-2 py-0.5">
                          {tag}
                        </span>
                      ))}
                      {typeof item.usageCount === "number" ? (
                        <span className="whitespace-nowrap">· {item.usageCount} 次使用</span>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() => go(item)}
                      className="shrink-0 rounded-[7px] bg-brand-soft px-2.5 py-1 text-[11px] font-medium text-brand-strong transition hover:bg-brand hover:text-white"
                    >
                      {meta.cta}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {active ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#0b1220]/55 backdrop-blur-[2px] sm:items-center sm:px-4"
          onClick={() => setActive(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={active.title}
            onClick={(event) => event.stopPropagation()}
            className="max-h-[92vh] w-full overflow-y-auto rounded-t-[18px] bg-surface shadow-[0_30px_90px_rgba(15,23,42,0.35)] sm:max-w-[760px] sm:rounded-[18px]"
          >
            <div className="relative aspect-[16/9] w-full overflow-hidden bg-surface-sunken">
              {active.kind === "video" && active.media ? (
                <video
                  key={active.id}
                  src={resolveCover(active.media)}
                  controls
                  playsInline
                  preload="metadata"
                  poster={active.cover ? resolveCover(active.cover) : undefined}
                  className="h-full w-full bg-black object-contain"
                />
              ) : active.cover ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={resolveCover(active.cover)} alt={active.title} className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-[36px] text-brand">▣</div>
              )}
              <button
                type="button"
                onClick={() => setActive(null)}
                aria-label="关闭"
                className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-full bg-[#0b1220]/60 text-[15px] text-white backdrop-blur transition hover:bg-[#0b1220]/80"
              >
                ×
              </button>
            </div>

            <div className="p-5 sm:p-6">
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="rounded-full bg-brand-soft px-2.5 py-1 font-medium text-brand-strong">
                  {active.category}
                </span>
                <span className="rounded-full bg-surface-muted px-2.5 py-1 text-ink-muted">
                  {KIND_META[active.kind].label}
                </span>
                {active.author ? (
                  <span className="rounded-full bg-surface-muted px-2.5 py-1 text-ink-muted">{active.author}</span>
                ) : null}
                {active.source === "submission" ? (
                  <span className="rounded-full bg-brand px-2.5 py-1 font-medium text-white">用户投稿</span>
                ) : null}
                {typeof active.usageCount === "number" ? (
                  <span className="text-ink-dim">{active.usageCount} 次使用</span>
                ) : null}
              </div>

              <h2 className="mt-3 text-[20px] font-semibold leading-7 text-ink-strong">{active.title}</h2>
              {active.description ? (
                <p className="mt-2 text-[13px] leading-6 text-ink">{active.description}</p>
              ) : null}

              {active.kind === "comic" ? (
                <div className="mt-4 rounded-[10px] border border-hairline bg-surface-muted p-3.5 text-[12px] leading-6 text-ink-muted">
                  {active.comicProjectId
                    ? "点击下方按钮将直接进入该剧本的漫剧带货向导，按步骤替换商品即可生成带货视频。"
                    : "点击下方按钮进入漫剧带货向导，先选择题材与风格再替换商品。"}
                </div>
              ) : null}

              {active.prompt ? (
                <div className="mt-4 rounded-[10px] border border-hairline bg-surface-muted p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[11px] font-medium text-ink-dim">
                      {active.kind === "comic" ? "项目剧本" : "提示词"}
                    </p>
                    <button
                      type="button"
                      onClick={() => void copyPrompt(active.prompt, active.kind === "comic" ? "项目剧本" : "提示词")}
                      className="text-[11px] text-brand-strong transition hover:underline"
                    >
                      复制
                    </button>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-[12px] leading-6 text-ink-muted">{active.prompt}</p>
                </div>
              ) : null}

              {active.tags.length ? (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {active.tags.map((tag) => (
                    <span key={tag} className="rounded-full bg-surface-muted px-2.5 py-1 text-[11px] text-ink-muted">
                      #{tag}
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => setActive(null)}
                  className="h-10 rounded-[9px] border border-hairline px-5 text-[13px] text-ink-muted transition hover:text-ink"
                >
                  关闭
                </button>
                <button
                  type="button"
                  onClick={() => go(active)}
                  className="h-10 rounded-[9px] bg-brand px-5 text-[13px] font-medium text-white shadow-sm transition hover:bg-brand-strong"
                >
                  {KIND_META[active.kind].modalCta}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
