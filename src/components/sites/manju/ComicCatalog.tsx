"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { Empty } from "@/components/ui/empty";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import {
  assetUrl,
  comicCategories,
  comicProjects,
  errorMessage,
  formatPoints,
  type ComicCategory,
  type ComicProject,
} from "@/lib/api";
import { cn } from "@/lib/utils";
import { useAuth } from "./providers";

type LoadState = "loading" | "ready" | "error";

const STYLE_PAGE_SIZE = 8;
const PLOT_PAGE_SIZE = 12;

const FLOW_STEPS = ["选剧情模板", "上传商品图", "AI优化剧本", "生成带货视频"];

function FlowStrip() {
  return (
    <ol className="flex snap-x gap-2 overflow-x-auto pb-1 sm:grid sm:grid-cols-2 sm:overflow-visible sm:pb-0 xl:grid-cols-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {FLOW_STEPS.map((label, index) => {
        const active = index === 0;
        return (
          <li
            key={label}
            className={cn(
              "flex min-w-[168px] shrink-0 snap-start items-center gap-2.5 rounded-[10px] border px-3 py-2 sm:min-w-0",
              active ? "border-brand bg-brand-soft" : "border-hairline bg-surface-muted",
            )}
          >
            <span
              className={cn(
                "grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold",
                active ? "bg-brand text-white" : "bg-surface text-ink-dim",
              )}
            >
              {index + 1}
            </span>
            <span
              className={cn(
                "truncate text-[12px]",
                active ? "font-medium text-brand-strong" : "text-ink-dim",
              )}
            >
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function pageItems(current: number, total: number): (number | "gap")[] {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const items: (number | "gap")[] = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) items.push("gap");
  for (let page = start; page <= end; page += 1) items.push(page);
  if (end < total - 1) items.push("gap");
  items.push(total);
  return items;
}

function Pager({
  page,
  totalPages,
  onChange,
  label,
}: {
  page: number;
  totalPages: number;
  onChange: (page: number) => void;
  label: string;
}) {
  if (totalPages <= 1) return null;
  const arrowClass =
    "inline-flex h-8 items-center rounded-[8px] border border-hairline bg-surface px-3 text-[12px] text-ink transition hover:border-brand/40 disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <nav aria-label={label} className="flex flex-wrap items-center justify-center gap-2">
      <button
        type="button"
        className={arrowClass}
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        上一页
      </button>
      {pageItems(page, totalPages).map((item, index) =>
        item === "gap" ? (
          <span key={`gap-${index}`} className="px-1 text-[12px] text-ink-dim">
            …
          </span>
        ) : (
          <button
            key={item}
            type="button"
            aria-current={item === page ? "page" : undefined}
            onClick={() => onChange(item)}
            className={cn(
              "grid h-8 w-8 place-items-center rounded-[8px] border text-[12px] transition",
              item === page
                ? "border-brand bg-brand-soft font-semibold text-brand-strong"
                : "border-hairline bg-surface text-ink-muted hover:border-brand/40 hover:text-ink",
            )}
          >
            {item}
          </button>
        ),
      )}
      <button
        type="button"
        className={arrowClass}
        disabled={page >= totalPages}
        onClick={() => onChange(page + 1)}
      >
        下一页
      </button>
    </nav>
  );
}

function StyleCard({ category }: { category: ComicCategory }) {
  const cover = assetUrl(category.cover_url);
  return (
    <Link
      href={`/console/comic?category=${category.id}`}
      className="group flex flex-col overflow-hidden rounded-[14px] border border-hairline bg-surface transition hover:border-brand/40 hover:shadow-card"
    >
      <div className="relative">
        {cover ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={cover}
            alt={category.name}
            className="h-40 w-full object-cover transition duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-40 w-full items-center justify-center bg-[linear-gradient(135deg,#ffe3d3,#fff3ec)] text-[30px] text-brand">
            ▣
          </div>
        )}
        <span className="absolute right-2.5 top-2.5 rounded-full bg-ink-strong/60 px-2.5 py-1 text-[11px] text-white backdrop-blur">
          {category.project_count} 个剧本
        </span>
      </div>
      <div className="flex flex-1 flex-col p-4">
        <h3 className="truncate text-[15px] font-semibold text-ink-strong">{category.name}</h3>
        <p className="mt-1.5 line-clamp-2 flex-1 text-[12px] leading-5 text-ink-muted">
          {category.description ||
            `内置 ${category.project_count} 个剧情模板，点进去挑选剧本即可开始创作。`}
        </p>
        <span className="mt-3 inline-flex items-center gap-1 text-[12px] font-medium text-brand">
          选择风格 <span aria-hidden="true">›</span>
        </span>
      </div>
    </Link>
  );
}

function PlotCard({ project }: { project: ComicProject }) {
  const cover = assetUrl(project.cover_url);
  return (
    <Link
      href={`/console/comic/${project.id}`}
      className="group flex flex-col overflow-hidden rounded-[14px] border border-hairline bg-surface transition hover:border-brand/40 hover:shadow-card"
    >
      {cover ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={cover}
          alt={project.title}
          className="h-40 w-full object-cover transition duration-300 group-hover:scale-[1.03]"
        />
      ) : (
        <div className="flex h-40 w-full items-center justify-center bg-[linear-gradient(135deg,#ffe3d3,#fff3ec)] text-[30px] text-brand">
          ▣
        </div>
      )}
      <div className="flex flex-1 flex-col p-4">
        <h3 className="truncate text-[14px] font-semibold text-ink-strong">{project.title}</h3>
        <p className="mt-1.5 line-clamp-2 flex-1 text-[12px] leading-5 text-ink-muted">
          {project.subtitle || "按该剧情改写剧本并生成带货视频"}
        </p>
        <span className="mt-3 inline-flex items-center gap-1 text-[12px] font-medium text-brand">
          选择剧本 <span aria-hidden="true">›</span>
        </span>
      </div>
    </Link>
  );
}

function CardSkeletonGrid({ count }: { count: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="overflow-hidden rounded-[14px] border border-hairline bg-surface">
          <Skeleton className="h-40 w-full rounded-none" />
          <div className="space-y-2 p-4">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-20" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ComicCatalog({ initialCategory }: { initialCategory?: number }) {
  const { user, ready } = useAuth();

  const [categories, setCategories] = useState<ComicCategory[]>([]);
  const [categoryState, setCategoryState] = useState<LoadState>("loading");
  const [categoryError, setCategoryError] = useState("");
  const [stylePage, setStylePage] = useState(1);

  const [projects, setProjects] = useState<ComicProject[]>([]);
  const [projectState, setProjectState] = useState<LoadState>("loading");
  const [projectError, setProjectError] = useState("");
  const [plotPage, setPlotPage] = useState(1);

  const [version, setVersion] = useState(0);

  const categoryId = initialCategory ?? 0;
  const selectedCategory = categoryId ? categories.find((item) => item.id === categoryId) : undefined;

  useEffect(() => {
    let alive = true;
    void comicCategories()
      .then((data) => {
        if (!alive) return;
        setCategories(data);
        setCategoryState("ready");
      })
      .catch((fetchError) => {
        if (!alive) return;
        setCategoryError(errorMessage(fetchError));
        setCategoryState("error");
      });
    return () => {
      alive = false;
    };
  }, [version]);

  useEffect(() => {
    if (!categoryId) return;
    let alive = true;
    void comicProjects(categoryId)
      .then((data) => {
        if (!alive) return;
        setProjects(data);
        setProjectState("ready");
      })
      .catch((fetchError) => {
        if (!alive) return;
        setProjectError(errorMessage(fetchError));
        setProjectState("error");
      });
    return () => {
      alive = false;
    };
  }, [categoryId, version]);

  function retry() {
    if (categoryState === "error") setCategoryState("loading");
    setProjectState("loading");
    setVersion((value) => value + 1);
  }

  if (!ready) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-36 w-full rounded-[14px]" />
        <CardSkeletonGrid count={8} />
      </div>
    );
  }

  if (categoryState === "error") {
    return (
      <ErrorState
        title="风格列表加载失败"
        description={categoryError}
        onRetry={() => {
          setCategoryState("loading");
          setVersion((value) => value + 1);
        }}
      />
    );
  }

  const stylePageCount = Math.max(1, Math.ceil(categories.length / STYLE_PAGE_SIZE));
  const safeStylePage = Math.min(stylePage, stylePageCount);
  const visibleStyles = categories.slice(
    (safeStylePage - 1) * STYLE_PAGE_SIZE,
    safeStylePage * STYLE_PAGE_SIZE,
  );

  const plotPageCount = Math.max(1, Math.ceil(projects.length / PLOT_PAGE_SIZE));
  const safePlotPage = Math.min(plotPage, plotPageCount);
  const visiblePlots = projects.slice(
    (safePlotPage - 1) * PLOT_PAGE_SIZE,
    safePlotPage * PLOT_PAGE_SIZE,
  );

  const pointsBadge = user ? (
    <div className="flex shrink-0 items-center gap-3 rounded-[10px] border border-hairline bg-surface-muted px-4 py-2.5">
      <span className="text-[12px] text-ink-muted">剩余点数</span>
      <strong className="text-[16px] text-brand-strong">{formatPoints(user.points)}</strong>
    </div>
  ) : null;

  const plotHeaderDesc = selectedCategory
    ? selectedCategory.description ||
      (projectState === "ready"
        ? `共 ${projects.length} 个剧情模板，选择一个剧本进入创作向导。`
        : "正在加载剧情模板…")
    : categoryState === "ready"
      ? "该风格不存在或已下架，请返回重新选择。"
      : "正在加载风格信息…";

  const plotCountLabel =
    projectState === "loading"
      ? "加载中…"
      : projectState === "error"
        ? "加载失败"
        : `${projects.length} 个剧本`;

  const styleCountLabel =
    categoryState === "loading"
      ? "加载中…"
      : `${categories.length} 个风格 · ${categories.reduce((total, item) => total + item.project_count, 0)} 个剧本`;

  return (
    <div className="space-y-5">
      {categoryId ? (
        <section className="rounded-[14px] border border-hairline bg-surface px-6 py-5">
          <Link
            href="/console/comic"
            className="text-[12px] text-brand transition hover:text-brand-strong"
          >
            ‹ 返回选择风格
          </Link>
          <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3.5">
              {selectedCategory?.cover_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={assetUrl(selectedCategory.cover_url)}
                  alt={selectedCategory.name}
                  className="h-16 w-24 shrink-0 rounded-[10px] border border-hairline object-cover"
                />
              ) : null}
              <div className="min-w-0">
                <h1 className="truncate text-[20px] font-semibold text-ink-strong">
                  {selectedCategory?.name ?? "选择剧本"}
                </h1>
                <p className="mt-1 text-[13px] text-ink-muted">{plotHeaderDesc}</p>
              </div>
            </div>
            {pointsBadge}
          </div>
          <div className="mt-4">
            <FlowStrip />
          </div>
        </section>
      ) : (
        <section className="rounded-[14px] border border-hairline bg-surface px-6 py-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <Link
                href="/console/"
                className="text-[12px] text-brand transition hover:text-brand-strong"
              >
                ‹ 返回工作台
              </Link>
              <h1 className="mt-2 text-[20px] font-semibold text-ink-strong">选择风格</h1>
              <p className="mt-1 text-[13px] text-ink-muted">
                {categoryState === "loading"
                  ? "正在加载漫剧风格…"
                  : `共 ${categories.length} 个漫剧风格，先选风格，再挑选剧情模板开始创作。`}
              </p>
            </div>
            {pointsBadge}
          </div>
          <div className="mt-4">
            <FlowStrip />
          </div>
        </section>
      )}

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[16px] font-semibold text-ink-strong">
            {categoryId ? "全部剧情模板" : "全部漫剧风格"}
          </h2>
          <span className="rounded-full bg-brand-soft px-3 py-1 text-[11px] text-brand-strong">
            {categoryId ? plotCountLabel : styleCountLabel}
          </span>
        </div>

        {categoryId ? (
          projectState === "error" ? (
            <ErrorState title="剧情模板加载失败" description={projectError} onRetry={retry} />
          ) : projectState === "loading" ? (
            <CardSkeletonGrid count={8} />
          ) : projects.length === 0 ? (
            <Empty
              title="该风格下暂无剧情模板"
              description="换一个风格看看，或稍后再来。"
              action={
                <Link
                  href="/console/comic"
                  className="inline-flex h-9 items-center rounded-[8px] border border-hairline bg-surface px-4 text-[13px] text-ink"
                >
                  返回选择风格
                </Link>
              }
            />
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {visiblePlots.map((item) => (
                  <PlotCard key={item.id} project={item} />
                ))}
              </div>
              <Pager
                page={safePlotPage}
                totalPages={plotPageCount}
                onChange={setPlotPage}
                label="剧情模板分页"
              />
            </>
          )
        ) : categoryState === "loading" ? (
          <CardSkeletonGrid count={8} />
        ) : categories.length === 0 ? (
          <Empty
            title="暂无上架风格"
            description="运营还没有上架漫剧风格，请稍后再来。"
          />
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {visibleStyles.map((item) => (
                <StyleCard key={item.id} category={item} />
              ))}
            </div>
            <Pager
              page={safeStylePage}
              totalPages={stylePageCount}
              onChange={setStylePage}
              label="风格分页"
            />
          </>
        )}
      </section>
    </div>
  );
}
