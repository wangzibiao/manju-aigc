import type { EcomPlan, EcomPlanItem } from "@/lib/ecommerce-visual";
import type { ImageQaReport } from "@/lib/image-qa";

export const GRAPHIC_PLATFORMS = ["xiaohongshu", "douyin_shop"] as const;

export type GraphicPlatform = (typeof GRAPHIC_PLATFORMS)[number];

export const GRAPHIC_DEFAULT_PLATFORM: GraphicPlatform = "xiaohongshu";

export const GRAPHIC_PAGE_COUNT = 6;
export const GRAPHIC_ASPECT = "3:4";
// 1242×1656 正好 3:4，满足小红书 / 抖音主图最低 1000 宽与 3:4 比例要求。
export const GRAPHIC_CARD_SPEC = { width: 1242, height: 1656 } as const;

export const GRAPHIC_PLATFORM_TONE: Record<
  GraphicPlatform,
  { label: string; accent: string; paper: string; cta: string; tag: string }
> = {
  xiaohongshu: {
    label: "小红书",
    accent: "#ff2e4d",
    paper: "#fff7f5",
    cta: "同款链接放主页啦，想要链接评论区扣 1～",
    tag: "#小红书好物",
  },
  douyin_shop: {
    label: "抖音",
    accent: "#fe2c55",
    paper: "#f7f7f8",
    cta: "同款已上架，点左下角小黄车看看～",
    tag: "#抖音好物",
  },
};

export function isGraphicPlatform(value: string): value is GraphicPlatform {
  return (GRAPHIC_PLATFORMS as readonly string[]).includes(value);
}

export function normalizeGraphicPlatform(value: unknown): GraphicPlatform {
  const clean = typeof value === "string" ? value.trim() : "";
  return isGraphicPlatform(clean) ? clean : GRAPHIC_DEFAULT_PLATFORM;
}

export type GraphicPageKind = "cover" | "hook" | "value" | "proof" | "scene" | "closing";

export const GRAPHIC_KIND_LABELS: Record<GraphicPageKind, string> = {
  cover: "封面钩子",
  hook: "痛点共鸣",
  value: "核心利益",
  proof: "细节证据",
  scene: "场景代入",
  closing: "收尾引导",
};

export type GraphicPageStatus = "pending" | "generating" | "succeeded" | "failed" | "ready";

export type GraphicCandidate = {
  task_id: number;
  url: string;
  state: string;
  at: number;
};

export type GraphicPage = {
  key: string;
  index: number;
  kind: GraphicPageKind;
  role: string;
  title: string;
  headline: string;
  bullets: string[];
  note: string;
  prompt: string;
  negative_prompt: string;
  aspect_ratio: typeof GRAPHIC_ASPECT;
  width: number;
  height: number;
  status: GraphicPageStatus;
  task_id: number | null;
  asset_url: string;
  card_url: string;
  error: string;
  candidates: GraphicCandidate[];
  qa: ImageQaReport | null;
};

export type GraphicArticle = {
  title: string;
  hook: string;
  body: string[];
  tags: string[];
  cta: string;
};

export type GraphicPack = {
  run_id: number;
  product_id: number;
  platform: GraphicPlatform;
  platform_label: string;
  mode: "skill" | "fallback";
  notice: string;
  style_lock: string;
  product_name: string;
  article: GraphicArticle;
  article_mode: "skill" | "fallback";
  article_notice: string;
  pages: GraphicPage[];
  reference_urls: string[];
  points_per_image: number;
  rendered_at: number;
  create_time: number;
};

export type GraphicPlanInput = {
  platform?: string;
  style_note?: string;
  requirement?: string;
};

export type GraphicProductInput = {
  title: string;
  category: string;
  brand: string;
  price_band: string;
  selling_points: string[];
  audience: string;
  scenes: string[];
  compliance_note: string;
};

export function graphicPageStatusLabel(status: string): string {
  if (status === "generating") return "生成中";
  if (status === "succeeded") return "已生成";
  if (status === "failed") return "生成失败";
  if (status === "ready") return "模板卡片";
  return "待生成";
}

export function isGraphicImagePage(page: Pick<GraphicPage, "kind">): boolean {
  return page.kind !== "closing";
}

function clampText(value: string, maxLength: number): string {
  const trimmed = value.trim();
  return trimmed.length > maxLength ? `${trimmed.slice(0, maxLength - 1)}…` : trimmed;
}

function cleanList(values: string[], limit: number): string[] {
  return values.map((value) => value.trim()).filter(Boolean).slice(0, limit);
}

/** 回退方案会带内部说明，不能出现在交付画面里。 */
function publicNote(value: string): string {
  const cleaned = value.trim();
  if (!cleaned) return "";
  if (/本地平台模板|未调用文案模型|Built from the local platform template/i.test(cleaned)) return "";
  return cleaned;
}

function itemAt(items: EcomPlanItem[], index: number): EcomPlanItem {
  return items[index % items.length];
}

export function graphicPagePromptFor(prompt: string, platformLabel: string): string {
  const lines = prompt
    .split("\n")
    .map((item) => item.trim())
    .filter((item) => item && !/^画幅\s*\d+:\d+/.test(item));
  lines.push(
    `画幅 3:4（1242×1656），${platformLabel}图文卡片竖版构图，商品主体完整，画面内不出现任何文字，为后期排版留出干净留白。`,
  );
  return lines.join("\n");
}

const PAGE_ORDER: { kind: GraphicPageKind; title: string; role: string }[] = [
  { kind: "cover", title: "封面钩子", role: "COVER" },
  { kind: "hook", title: "痛点共鸣", role: "P1" },
  { kind: "value", title: "核心利益", role: "P2" },
  { kind: "proof", title: "细节证据", role: "P3" },
  { kind: "scene", title: "场景代入", role: "P4" },
  { kind: "closing", title: "收尾引导", role: "TEXT" },
];

function imagePage(
  kind: GraphicPageKind,
  item: EcomPlanItem,
  overlay: { headline: string; bullets: string[]; note: string },
  platformLabel: string,
): GraphicPage {
  return {
    key: `${kind}:${item.id}`,
    index: 0,
    kind,
    role: item.role,
    title: PAGE_ORDER.find((page) => page.kind === kind)?.title ?? kind,
    headline: clampText(overlay.headline, 40),
    bullets: cleanList(overlay.bullets, 3).map((value) => clampText(value, 40)),
    note: clampText(publicNote(overlay.note), 100),
    prompt: graphicPagePromptFor(item.prompt, platformLabel),
    negative_prompt: item.negativePrompt,
    aspect_ratio: GRAPHIC_ASPECT,
    width: GRAPHIC_CARD_SPEC.width,
    height: GRAPHIC_CARD_SPEC.height,
    status: "pending",
    task_id: null,
    asset_url: "",
    card_url: "",
    error: "",
    candidates: [],
    qa: null,
  };
}

function closingPage(product: GraphicProductInput, platform: GraphicPlatform): GraphicPage {
  const tone = GRAPHIC_PLATFORM_TONE[platform];
  const audienceLine = product.audience ? `适合${product.audience}` : "";
  return {
    key: "closing",
    index: 0,
    kind: "closing",
    role: "TEXT",
    title: "收尾引导",
    headline: clampText(product.title, 40),
    bullets: cleanList(
      [audienceLine, ...product.scenes.slice(0, 2), product.selling_points[0] ?? ""],
      3,
    ),
    note: tone.cta,
    prompt: "",
    negative_prompt: "",
    aspect_ratio: GRAPHIC_ASPECT,
    width: GRAPHIC_CARD_SPEC.width,
    height: GRAPHIC_CARD_SPEC.height,
    status: "ready",
    task_id: null,
    asset_url: "",
    card_url: "",
    error: "",
    candidates: [],
    qa: null,
  };
}

/**
 * 图文包固定 6 张 3:4 卡片：5 张 AI 图（封面 + 4 张内页）+ 1 张模板收尾页。
 * 文案沿用电商 Skill 方案的逐图卡片，保证与主图/详情页同源。
 */
export function buildGraphicPages(
  plan: EcomPlan,
  product: GraphicProductInput,
  platform: GraphicPlatform,
): GraphicPage[] {
  const items = plan.items.filter((item) => item.prompt.trim());
  if (!items.length) {
    throw Object.assign(new Error("方案没有可用的画面提示词"), { status: 400 });
  }
  const platformLabel = GRAPHIC_PLATFORM_TONE[platform].label;
  const points = product.selling_points;
  const audienceLine = product.audience ? `适合${product.audience}` : "";
  const [coverItem, hookItem, valueItem, proofItem, sceneItem] = [0, 1, 2, 3, 4].map((index) =>
    itemAt(items, index),
  );

  const cover = imagePage(
    "cover",
    coverItem,
    {
      headline: coverItem.copy.headline || product.title,
      bullets: cleanList([...coverItem.copy.subs, points[0] ?? ""], 2),
      note: publicNote(coverItem.copy.note) || audienceLine,
    },
    platformLabel,
  );
  const hook = imagePage(
    "hook",
    hookItem,
    {
      headline: hookItem.copy.headline || points[0] || product.title,
      bullets: points.length ? points.slice(0, 2) : hookItem.copy.subs,
      note: hookItem.copy.note,
    },
    platformLabel,
  );
  const value = imagePage(
    "value",
    valueItem,
    {
      headline: valueItem.copy.headline || points[1] || "核心利益",
      bullets: points.length > 1 ? points.slice(1, 3) : valueItem.copy.subs,
      note: valueItem.copy.note,
    },
    platformLabel,
  );
  const proof = imagePage(
    "proof",
    proofItem,
    {
      headline: proofItem.copy.headline || "看得见的细节",
      bullets: proofItem.copy.subs.length ? proofItem.copy.subs : points.slice(2, 4),
      note: proofItem.copy.note,
    },
    platformLabel,
  );
  const scene = imagePage(
    "scene",
    sceneItem,
    {
      headline: sceneItem.copy.headline || "日常真实使用",
      bullets: product.scenes.length ? product.scenes : sceneItem.copy.subs,
      note: publicNote(sceneItem.copy.note) || audienceLine,
    },
    platformLabel,
  );
  const closing = closingPage(product, platform);

  return [cover, hook, value, proof, scene, closing]
    .slice(0, GRAPHIC_PAGE_COUNT)
    .map((page, index) => ({ ...page, index }));
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function clean(value: unknown, maxLength: number): string {
  return typeof value === "string" ? clampText(value.replace(/\s+/g, " ").trim(), maxLength) : "";
}

function listOf(value: unknown, limit: number, maxLength: number): string[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[；;\n]/)
      : [];
  return cleanList(
    raw.map((item) => (typeof item === "string" ? clampText(item, maxLength) : "")),
    limit,
  );
}

/** 模型未启用或失败时，用商品档案拼出平台语气的长文；不编造资质与价格。 */
export function fallbackGraphicArticle(
  product: GraphicProductInput,
  platform: GraphicPlatform,
): GraphicArticle {
  const tone = GRAPHIC_PLATFORM_TONE[platform];
  const points = product.selling_points.filter(Boolean);
  const scenes = product.scenes.filter(Boolean);
  const title = clampText(
    `${product.title}${product.audience ? `，${product.audience}可以看看` : "，真实使用分享"}`,
    40,
  );
  const hook = clampText(
    points[0]
      ? `最近在用的${product.title}，最想先说的一点是：${points[0]}。`
      : `最近在用的${product.title}，整理几点真实感受给同样在挑${product.category || "好物"}的你。`,
    120,
  );
  const body = [
    points[0] ? `${points[0]}，是这次用下来最直观的感受。` : "",
    points[1] ? `另一个让我留下它的原因是${points[1]}，日常用起来省心。` : "",
    scenes.length ? `通勤、${scenes.slice(0, 2).join("、")}这些场景都能用上，不挑搭配。` : "",
    product.audience ? `更适合${product.audience}，按自己的需求选就好。` : "",
    `没有夸大的功效，也不编价格和赠品，${product.brand || "这款"}就是把基础体验做好。`,
  ].filter(Boolean);
  const tags = Array.from(
    new Set(
      [
        product.brand ? `#${product.brand}` : "",
        product.category ? `#${product.category}` : "",
        scenes[0] ? `#${scenes[0]}` : "",
        tone.tag,
      ].filter(Boolean),
    ),
  ).slice(0, 5);
  return {
    title,
    hook,
    body: body.slice(0, 5),
    tags,
    cta: tone.cta,
  };
}

export function normalizeGraphicArticle(
  value: unknown,
  fallback: GraphicArticle,
): GraphicArticle {
  const data = recordOf(value);
  const title = clean(data.title ?? data.headline ?? data.name, 40);
  const hook = clean(data.hook ?? data.opening ?? data.intro, 120);
  const body = listOf(data.body ?? data.paragraphs ?? data.content, 6, 300);
  const tags = listOf(data.tags ?? data.hashtags ?? data.topics, 6, 20).map((tag) =>
    tag.startsWith("#") ? tag : `#${tag}`,
  );
  const cta = clean(data.cta ?? data.call_to_action ?? data.ending, 60);
  return {
    title: title || fallback.title,
    hook: hook || fallback.hook,
    body: body.length ? body : fallback.body,
    tags: tags.length ? tags : fallback.tags,
    cta: cta || fallback.cta,
  };
}

export function graphicArticleMarkdown(article: GraphicArticle): string {
  const blocks = [
    `# ${article.title}`,
    article.hook,
    article.body.join("\n\n"),
    article.tags.join(" "),
    article.cta,
  ].filter((block) => block.trim());
  return `${blocks.join("\n\n")}\n`;
}

export function graphicArticleFromRecord(value: unknown): GraphicArticle | null {
  const data = recordOf(value);
  const title = clean(data.title, 40);
  if (!title) return null;
  return {
    title,
    hook: clean(data.hook, 120),
    body: listOf(data.body, 6, 300),
    tags: listOf(data.tags, 6, 20),
    cta: clean(data.cta, 60),
  };
}
