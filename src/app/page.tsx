import { and, desc, eq, isNull } from "drizzle-orm";

import { DarkHeader } from "@/components/sites/manju/DarkHeader";
import { HomeFooter } from "@/components/sites/manju/Footers";
import { HomeContentFeed, type HomeFeedItem } from "@/components/sites/manju/HomeContentFeed";
import { db, projects } from "@/server/db";
import { listComicShowcaseProjects } from "@/server/comics";
import { listPublishedContent, type EditorialItem } from "@/server/content-workflow";

// P1: ISR 缓存 60 秒，重复访问不重跑 DB
export const revalidate = 60;

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function submissionToFeedItem(row: {
  id: number;
  title: string | null;
  coverUrl: string | null;
  meta: unknown;
}): HomeFeedItem | null {
  const meta =
    row.meta && typeof row.meta === "object" ? (row.meta as Record<string, unknown>) : {};
  const assets = Array.isArray(meta.assets) ? meta.assets : [];

  let cover = row.coverUrl?.trim() ?? "";
  if (!cover) {
    for (const asset of assets) {
      if (!asset || typeof asset !== "object") continue;
      const url = readString((asset as Record<string, unknown>).url);
      if (url) {
        cover = url;
        break;
      }
    }
  }
  if (!cover) return null;

  const prompt = readString(meta.prompt);
  const kind = meta.type === "image" ? "image" : "video";
  if (!prompt) return null;

  return {
    id: `submission-${row.id}`,
    kind,
    title: row.title?.trim() || "用户投稿作品",
    category: readString(meta.category) || "其他",
    cover,
    author: readString(meta.author) || undefined,
    description: readString(meta.description) || undefined,
    prompt,
    tags: [],
    source: "submission",
  };
}

async function loadApprovedSubmissions(): Promise<HomeFeedItem[]> {
  try {
    const rows = await db
      .select({
        id: projects.id,
        title: projects.title,
        coverUrl: projects.coverUrl,
        meta: projects.meta,
      })
      .from(projects)
      .where(
        and(
          eq(projects.type, "submission"),
          eq(projects.status, "approved"),
          isNull(projects.deletedAt),
        ),
      )
      .orderBy(desc(projects.createTime))
      .limit(24);

    return rows
      .map((row) => submissionToFeedItem(row))
      .filter((item): item is HomeFeedItem => item !== null);
  } catch {
    return [];
  }
}

async function loadPublishedEditorial(): Promise<EditorialItem[]> {
  try {
    return await listPublishedContent(120);
  } catch {
    return [];
  }
}

function buildEditorialFeed(rows: EditorialItem[]): HomeFeedItem[] {
  return rows
    .filter((item) => item.kind !== "comic")
    .map((item) => ({
      id: `editorial-${item.id}`,
      kind: item.kind,
      title: item.title,
      category: item.category,
      cover: item.coverUrl,
      author: item.author,
      description: item.description || undefined,
      prompt: item.prompt,
      tags: item.tags,
      source: "editorial" as const,
    }));
}

async function loadComicProjects(): Promise<
  {
    id: number;
    title: string;
    subtitle: string | null;
    coverUrl: string | null;
    baseScript: string;
    categoryName: string;
  }[]
> {
  try {
    return await listComicShowcaseProjects();
  } catch {
    return [];
  }
}

function mergeComicWithEditorial(
  comicProjects: Awaited<ReturnType<typeof loadComicProjects>>,
  editorialRows: EditorialItem[],
): HomeFeedItem[] {
  const overrides = new Map(
    editorialRows
      .filter((item) => item.kind === "comic" && item.comicProjectId > 0)
      .map((item) => [item.comicProjectId, item]),
  );
  return comicProjects.flatMap((project) => {
    const override = overrides.get(project.id);
    const cover = override?.coverUrl || project.coverUrl || "";
    if (!cover) return [];
    return [
      {
        id: `comic-${project.id}`,
        kind: "comic" as const,
        title: override?.title || project.title,
        category: override?.category || project.categoryName || "漫剧带货",
        cover,
        author: override?.author || undefined,
        description: override?.description || project.subtitle || undefined,
        prompt: project.baseScript.trim(),
        tags: override?.tags ?? [],
        source: "comic" as const,
        comicProjectId: project.id,
      },
    ];
  });
}

export default async function HomePage() {
  // P0: 三条查询全部并行（之前第三条等前两条返回后才开始）
  const [submitted, editorial, comicProjects] = await Promise.all([
    loadApprovedSubmissions(),
    loadPublishedEditorial(),
    loadComicProjects(),
  ]);
  const comicItems = mergeComicWithEditorial(comicProjects, editorial);
  const items: HomeFeedItem[] = [
    ...comicItems,
    ...buildEditorialFeed(editorial),
    ...submitted,
  ];

  const comicCount = items.filter((item) => item.kind === "comic").length;
  const videoCount = items.filter((item) => item.kind === "video").length;
  const imageCount = items.filter((item) => item.kind === "image").length;
  const categoryCount = new Set(items.map((item) => item.category)).size;

  return (
    <div className="flex min-h-screen flex-col bg-[var(--tool-bg)]">
      <DarkHeader />
      <main className="flex-1">
        <section className="mx-auto w-full max-w-[1320px] px-4 pt-6 sm:px-5">
          <div className="relative overflow-hidden rounded-[var(--site-radius,20px)] border border-hairline bg-surface px-6 py-8 shadow-sm md:px-10 md:py-9">
            <div aria-hidden className="site-theme-gradient pointer-events-none absolute inset-x-0 top-0 h-1" />
            <div
              aria-hidden
              className="site-theme-orb-start pointer-events-none absolute -left-24 -top-24 h-64 w-64 rounded-full"
            />
            <div
              aria-hidden
              className="site-theme-orb-end pointer-events-none absolute -bottom-24 -right-24 h-64 w-64 rounded-full"
            />
            <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-ink-dim">Showcase</p>
            <h1 className="mt-3 text-[26px] font-bold tracking-tight text-ink-strong md:text-[32px]">
              内容广场：挑一个喜欢的，直接做同款
            </h1>
            <p className="mt-3 max-w-[760px] text-[14px] leading-7 text-ink-muted">
              漫剧带货案例点开即可进入漫剧向导；视频与图片提示词灵感可一键带入生成工具，提示词自动填好，改改商品就能出片。
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-[12px] text-ink-muted">
              <span>
                共 <strong className="text-[15px] font-semibold text-ink-strong">{items.length}</strong> 条内容
              </span>
              <span>
                <strong className="text-[15px] font-semibold text-ink-strong">{categoryCount}</strong> 个分类
              </span>
              <span className="rounded-full bg-surface-muted px-3 py-1 text-[11px] text-ink-muted">
                漫剧带货 {comicCount}
              </span>
              <span className="rounded-full bg-surface-muted px-3 py-1 text-[11px] text-ink-muted">
                视频提示词 {videoCount}
              </span>
              <span className="rounded-full bg-surface-muted px-3 py-1 text-[11px] text-ink-muted">
                图片提示词 {imageCount}
              </span>
            </div>
          </div>
        </section>
        <HomeContentFeed items={items} />
      </main>
      <HomeFooter />
    </div>
  );
}
