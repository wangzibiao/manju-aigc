import { and, desc, eq } from "drizzle-orm";
import sharp from "sharp";

import { channelSpecIdForPlatform } from "@/lib/channel-specs";
import {
  summarizeQa,
  type ImageQaReport,
  type ProductionDeliverable,
  type QaSummaryStatus,
} from "@/lib/image-qa";
import { wrapDetailText } from "@/lib/product-detail-pages";
import {
  GRAPHIC_ASPECT,
  GRAPHIC_CARD_SPEC,
  GRAPHIC_KIND_LABELS,
  GRAPHIC_PLATFORM_TONE,
  buildGraphicPages,
  fallbackGraphicArticle,
  isGraphicImagePage,
  isGraphicPlatform,
  normalizeGraphicArticle,
  normalizeGraphicPlatform,
  type GraphicArticle,
  type GraphicCandidate,
  type GraphicPack,
  type GraphicPage,
  type GraphicPlanInput,
  type GraphicPlatform,
  type GraphicProductInput,
} from "@/lib/product-graphic-pack";
import { generateReverseCopy, optionalScene } from "@/server/ai";
import { validateChannelImages } from "@/server/channel-specs";
import { resolveGenerationBilling } from "@/server/billing-points";
import { createGeneration, getGenerationStatus } from "@/server/creations";
import { db } from "@/server/db";
import { deliverables, runs } from "@/server/db/schema";
import { buildEcomPlan } from "@/server/ecom-visual";
import { saveUploadedMedia } from "@/server/media-store";
import { getProduct } from "@/server/products";
import { inspectProductionImage } from "@/server/production/image-qa";
import { loadMediaBuffer, productImageReferenceUrls } from "@/server/production/media";
import { loadBillingPoints } from "@/server/workflow-billing";

export const GRAPHIC_PACK_RECIPE = "products:graphic_pack";
export const GRAPHIC_PAGE_RECIPE = "products:graphic_page";

const CANDIDATE_LIMIT = 8;
const FONT_STACK =
  "'Microsoft YaHei','PingFang SC','Noto Sans CJK SC','Hiragino Sans GB',sans-serif";

const ARTICLE_GUIDE = [
  "你是小红书 / 抖音图文带货的种草长文作者，只写真实、克制、可核对的内容。",
  "结构：标题（≤20字，有钩子但不夸张）→ 开头一句共鸣 → 3–5 段正文（每段 1–3 句，讲清使用感受与场景）→ 3–5 个话题标签 → 结尾一句行动引导。",
  "硬性规则：只使用用户提供的商品名、卖点、场景与人群；不编造价格、赠品、销量、排名、检测报告、认证或功效；不写绝对化用语；不虚构使用前后对比。",
  "语气按平台区分：小红书偏第一人称体验分享，抖音偏直接利落的口播感。",
  "只输出 JSON，不要 Markdown 代码块或解释。",
].join("\n");

type GraphicOutput = {
  platform: string;
  platform_label: string;
  mode: "skill" | "fallback";
  notice: string;
  article_notice: string;
  style_lock: string;
  product_name: string;
  article: GraphicArticle;
  article_mode: "skill" | "fallback";
  pages: GraphicPage[];
  reference_urls: string[];
  points_per_image: number;
  rendered_at: number;
  request: {
    platform: string;
    style_note: string;
    requirement: string;
  };
};

function httpError(message: string, status: 400 | 404 | 409 = 400): Error {
  return Object.assign(new Error(message), { status });
}

function text(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function seconds(value: Date | null): number {
  return value ? Math.floor(value.getTime() / 1000) : 0;
}

function toPack(row: typeof runs.$inferSelect): GraphicPack {
  const output = (row.output ?? {}) as Partial<GraphicOutput>;
  const platform = normalizeGraphicPlatform(output.platform);
  return {
    run_id: row.id,
    product_id: row.productId ?? 0,
    platform,
    platform_label: output.platform_label ?? GRAPHIC_PLATFORM_TONE[platform].label,
    mode: output.mode === "skill" ? "skill" : "fallback",
    notice: output.notice ?? "",
    style_lock: output.style_lock ?? "",
    product_name: output.product_name ?? "",
    article: output.article ?? { title: "", hook: "", body: [], tags: [], cta: "" },
    article_mode: output.article_mode === "skill" ? "skill" : "fallback",
    article_notice: output.article_notice ?? "",
    pages: (output.pages ?? []).map((page) => ({
      ...page,
      card_url: page.card_url ?? "",
      qa: page.qa ?? null,
    })),
    reference_urls: output.reference_urls ?? [],
    points_per_image: output.points_per_image ?? 0,
    rendered_at: output.rendered_at ?? 0,
    create_time: seconds(row.createTime),
  };
}

function packOutput(pack: GraphicPack, request: GraphicOutput["request"]): GraphicOutput {
  return {
    platform: pack.platform,
    platform_label: pack.platform_label,
    mode: pack.mode,
    notice: pack.notice,
    article_notice: pack.article_notice,
    style_lock: pack.style_lock,
    product_name: pack.product_name,
    article: pack.article,
    article_mode: pack.article_mode,
    pages: pack.pages,
    reference_urls: pack.reference_urls,
    points_per_image: pack.points_per_image,
    rendered_at: pack.rendered_at,
    request,
  };
}

async function imagePoints(): Promise<number> {
  const points = await loadBillingPoints();
  return Math.max(0, Math.round(points.get("image_generate") ?? 8));
}

async function generateArticle(
  userId: number,
  platform: GraphicPlatform,
  product: GraphicProductInput,
  plan: { productName: string; drivingForce: string; audience: string; styleLock: string },
  runId?: number | null,
): Promise<{ article: GraphicArticle; mode: "skill" | "fallback"; notice: string }> {
  const tone = GRAPHIC_PLATFORM_TONE[platform];
  const fallback = fallbackGraphicArticle(product, platform);
  const source = [
    `商品名：${plan.productName || product.title}`,
    `品类：${product.category || "未提供"}${product.brand ? `；品牌：${product.brand}` : ""}`,
    `目标人群：${product.audience || "未提供"}`,
    `核心卖点：${product.selling_points.join("；") || "未提供"}`,
    `使用场景：${product.scenes.join("、") || "未提供"}`,
    `成交驱动力：${plan.drivingForce || "未提供"}`,
    product.compliance_note ? `合规要求：${product.compliance_note}` : "",
    `平台：${tone.label}，正文语气按平台习惯。`,
  ]
    .filter(Boolean)
    .join("\n");
  const schema = [
    "只输出 JSON，字段如下：",
    JSON.stringify(
      {
        title: "标题，≤20 字，有钩子但不夸张",
        hook: "开头一句共鸣文案，≤60 字",
        body: ["正文段落，3–5 段，每段 1–3 句"],
        tags: ["#话题标签，3–5 个"],
        cta: "结尾行动引导，≤30 字",
      },
      null,
      2,
    ),
    "不要添加额外字段；不要输出价格、赠品、销量、排名、认证或功效声明。",
  ].join("\n");

  const copy = await optionalScene(
    "copy_generate",
    (config, report) =>
      generateReverseCopy(
        config,
        {
          operationLabel: `图文带货种草长文（${tone.label}）`,
          guide: ARTICLE_GUIDE,
          source,
          mediaType: "text",
          mediaSummary: plan.drivingForce,
          schema,
        },
        report,
      ),
    { userId, capability: "text.generate", runId: runId ?? null },
  ).catch(() => null);

  const data = copy?.data ?? null;
  const usable =
    data &&
    typeof data.title === "string" &&
    data.title.trim().length > 0 &&
    Array.isArray(data.body) &&
    data.body.length > 0;
  if (!usable) {
    return {
      article: fallback,
      mode: "fallback",
      notice: copy
        ? "文案模型未返回可用长文，已按商品档案拼装。"
        : "后台未启用文案生成接口，长文由商品档案拼装。",
    };
  }
  return {
    article: normalizeGraphicArticle(data, fallback),
    mode: "skill",
    notice: `已按${tone.label}语气生成种草长文。`,
  };
}

export async function planGraphicPack(
  userId: number,
  productId: number,
  request: GraphicPlanInput = {},
): Promise<GraphicPack> {
  const rawPlatform = text(request.platform, 32);
  if (rawPlatform && !isGraphicPlatform(rawPlatform)) {
    throw httpError("图文包目前支持小红书与抖音，其他平台请使用主图或详情页生产线");
  }
  const platform = normalizeGraphicPlatform(rawPlatform);
  const tone = GRAPHIC_PLATFORM_TONE[platform];
  const styleNote = text(request.style_note, 500);
  const requirement = text(request.requirement, 2_000);
  const { product } = await getProduct(userId, productId);
  const referenceUrls = await productImageReferenceUrls(userId, productId);
  const productInput: GraphicProductInput = {
    title: product.title,
    category: product.category,
    brand: product.brand,
    price_band: product.price_band,
    selling_points: product.selling_points,
    audience: product.audience,
    scenes: product.scenes,
    compliance_note: product.compliance_note,
  };

  const payload: GraphicOutput["request"] = {
    platform,
    style_note: styleNote,
    requirement,
  };
  const startedAt = new Date();
  const [row] = await db
    .insert(runs)
    .values({
      userId,
      kind: "tool",
      recipeKey: GRAPHIC_PACK_RECIPE,
      recipeVersion: "m4-v1",
      status: "running",
      estimatePoints: 0,
      actualPoints: 0,
      productId,
      inputs: {
        request: payload,
        product_title: product.title,
      },
      manifestSnapshot: {
        source: "products",
        product: {
          id: product.id,
          title: product.title,
          category: product.category,
          brand: product.brand,
          selling_points: product.selling_points,
        },
        platform,
      },
      startedAt,
      updateTime: startedAt,
    })
    .returning();
  if (!row) throw httpError("创建图文包方案失败");

  const { plan, pages, article, points } = await (async () => {
    const { plan: generated } = await buildEcomPlan(
      userId,
      {
        platform,
        scope: "main",
        limit: 5,
        productName: product.title,
        audience: product.audience,
        sellingPoints: product.selling_points.join("；"),
        styleNote,
        requirement: [requirement, product.compliance_note].filter(Boolean).join("；"),
        textMode: "blank",
        imageUrls: referenceUrls,
      },
      { runId: row.id },
    );
    const builtPages = buildGraphicPages(generated, productInput, platform);
    const builtArticle = await generateArticle(
      userId,
      platform,
      productInput,
      {
        productName: generated.productName,
        drivingForce: generated.drivingForce,
        audience: generated.audience,
        styleLock: generated.styleLock,
      },
      row.id,
    );
    return {
      plan: generated,
      pages: builtPages,
      article: builtArticle,
      points: await imagePoints(),
    };
  })().catch(async (cause) => {
    const failedAt = new Date();
    const message = cause instanceof Error ? cause.message : String(cause);
    await db
      .update(runs)
      .set({
        status: "failed",
        error: message.slice(0, 4_000),
        finishedAt: failedAt,
        updateTime: failedAt,
      })
      .where(eq(runs.id, row.id))
      .catch(() => undefined);
    throw cause;
  });
  const finishedAt = new Date();
  const [updated] = await db
    .update(runs)
    .set({
      status: "succeeded",
      output: {
        platform,
        platform_label: tone.label,
        mode: plan.mode,
        notice: plan.notice,
        article_notice: article.notice,
        style_lock: plan.styleLock,
        product_name: plan.productName,
        article: article.article,
        article_mode: article.mode,
        pages,
        reference_urls: referenceUrls,
        points_per_image: points,
        rendered_at: 0,
        request: payload,
      } satisfies GraphicOutput,
      finishedAt,
      updateTime: finishedAt,
    })
    .where(eq(runs.id, row.id))
    .returning();
  if (!updated) throw httpError("创建图文包方案失败");
  return toPack(updated);
}

async function findPackRow(
  userId: number,
  productId: number,
  runId?: number | null,
): Promise<typeof runs.$inferSelect | null> {
  const condition = runId
    ? and(
        eq(runs.id, runId),
        eq(runs.userId, userId),
        eq(runs.productId, productId),
        eq(runs.recipeKey, GRAPHIC_PACK_RECIPE),
        eq(runs.status, "succeeded"),
      )
    : and(
        eq(runs.userId, userId),
        eq(runs.productId, productId),
        eq(runs.recipeKey, GRAPHIC_PACK_RECIPE),
        eq(runs.status, "succeeded"),
      );
  const [row] = await db.select().from(runs).where(condition).orderBy(desc(runs.id)).limit(1);
  return row ?? null;
}

export async function getGraphicPack(
  userId: number,
  productId: number,
  runId?: number | null,
): Promise<GraphicPack | null> {
  const row = await findPackRow(userId, productId, runId);
  return row ? toPack(row) : null;
}

async function mutatePack(
  userId: number,
  productId: number,
  runId: number,
  mutate: (pack: GraphicPack) => void,
): Promise<GraphicPack> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(runs)
      .where(
        and(
          eq(runs.id, runId),
          eq(runs.userId, userId),
          eq(runs.productId, productId),
          eq(runs.recipeKey, GRAPHIC_PACK_RECIPE),
        ),
      )
      .limit(1)
      .for("update");
    if (!row) throw httpError("图文包方案不存在", 404);
    const pack = toPack(row);
    mutate(pack);
    const previous = (row.output ?? {}) as Partial<GraphicOutput>;
    const request = previous.request ?? {
      platform: pack.platform,
      style_note: "",
      requirement: "",
    };
    await tx
      .update(runs)
      .set({ output: packOutput(pack, request), updateTime: new Date() })
      .where(eq(runs.id, runId));
    return pack;
  });
}

function findPage(pack: GraphicPack, key: string): GraphicPage {
  const page = pack.pages.find((item) => item.key === key);
  if (!page) throw httpError("卡片不存在，请刷新方案", 404);
  return page;
}

function stateToStatus(state: string): GraphicPage["status"] {
  if (state === "succeeded") return "succeeded";
  if (state === "failed" || state === "canceled") return "failed";
  return "generating";
}

function syncCandidate(page: GraphicPage, taskId: number, url: string, state: string): void {
  const at = Math.floor(Date.now() / 1000);
  const existing = page.candidates.find((item) => item.task_id === taskId);
  if (existing) {
    existing.url = url || existing.url;
    existing.state = state;
    return;
  }
  page.candidates.unshift({ task_id: taskId, url, state, at });
  page.candidates = page.candidates.slice(0, CANDIDATE_LIMIT);
}

export async function generateGraphicPage(
  userId: number,
  productId: number,
  input: { run_id: number; page_key: string; force?: boolean },
): Promise<{
  pack: GraphicPack;
  page: GraphicPage;
  task_id: number;
  state: string;
  points: number;
}> {
  const pack = await getGraphicPack(userId, productId, input.run_id);
  if (!pack) throw httpError("图文包方案不存在", 404);
  const page = findPage(pack, input.page_key);
  if (!isGraphicImagePage(page)) throw httpError("收尾页由模板排版，无需生成图片");
  if (page.status === "generating" && page.task_id && !input.force) {
    throw httpError("该卡片正在生成，请稍候", 409);
  }

  const points = pack.points_per_image;
  const resolution = `${GRAPHIC_CARD_SPEC.width}x${GRAPHIC_CARD_SPEC.height}`;
  const billing = await resolveGenerationBilling({
    type: "image",
    scene: "image_generate",
    resolution,
    count: 1,
    remark: `图文包 · ${GRAPHIC_KIND_LABELS[page.kind]}`,
  });
  const task = await createGeneration(userId, {
    type: "image",
    prompt: page.prompt,
    negativePrompt: page.negative_prompt,
    referenceUrls: pack.reference_urls.slice(0, 3),
    options: {
      product_id: productId,
      recipe_key: GRAPHIC_PAGE_RECIPE,
      pack_run_id: pack.run_id,
      page_key: page.key,
      aspect_ratio: GRAPHIC_ASPECT,
      resolution,
      count: "1",
    },
    billing: billing
      ? {
          points: billing.points,
          scene: billing.scene,
          remark: billing.remark,
          dynamicRules: billing.dynamicRules,
          pricing: billing.pricing,
          usage: billing.usage,
        }
      : undefined,
  });

  const assetUrl = Array.isArray(task.assets) ? task.assets[0]?.url ?? "" : "";
  const state = task.state;
  const updated = await mutatePack(userId, productId, pack.run_id, (current) => {
    const target = findPage(current, page.key);
    target.task_id = task.id;
    target.status = stateToStatus(state);
    target.error = "";
    target.qa = null;
    target.card_url = "";
    if (assetUrl) target.asset_url = assetUrl;
    syncCandidate(target, task.id, assetUrl, state);
    current.rendered_at = 0;
  });

  return {
    pack: updated,
    page: findPage(updated, page.key),
    task_id: task.id,
    state,
    points,
  };
}

export async function selectGraphicCandidate(
  userId: number,
  productId: number,
  input: { run_id: number; page_key: string; task_id: number },
): Promise<GraphicPack> {
  const pack = await getGraphicPack(userId, productId, input.run_id);
  if (!pack) throw httpError("图文包方案不存在", 404);
  const page = findPage(pack, input.page_key);
  const candidate: GraphicCandidate | undefined = page.candidates.find(
    (item) => item.task_id === input.task_id,
  );
  if (!candidate) throw httpError("候选图不存在", 404);

  let url = candidate.url;
  let state = candidate.state;
  if (!url) {
    const task = await getGenerationStatus(userId, "image", String(candidate.task_id));
    state = task.state;
    url = Array.isArray(task.assets) ? task.assets[0]?.url ?? "" : "";
  }

  return mutatePack(userId, productId, pack.run_id, (current) => {
    const target = findPage(current, page.key);
    target.asset_url = url;
    target.qa = null;
    target.card_url = "";
    if (state === "succeeded") target.status = "succeeded";
    if (state === "failed" || state === "canceled") target.status = "failed";
    syncCandidate(target, candidate.task_id, url, state);
    current.rendered_at = 0;
  });
}

export async function refreshGraphicPack(
  userId: number,
  productId: number,
  runId: number,
): Promise<GraphicPack> {
  const initial = await getGraphicPack(userId, productId, runId);
  if (!initial) throw httpError("图文包方案不存在", 404);

  const updates = new Map<string, { status: GraphicPage["status"]; url: string; state: string }>();
  for (const page of initial.pages) {
    if (!page.task_id || page.status !== "generating") continue;
    try {
      const task = await getGenerationStatus(userId, "image", String(page.task_id));
      const url = Array.isArray(task.assets) ? task.assets[0]?.url ?? "" : "";
      updates.set(page.key, { status: stateToStatus(task.state), url, state: task.state });
    } catch {
      // 任务已被删除或查询失败时保持现状，等待下一次刷新
    }
  }
  if (!updates.size) return initial;

  return mutatePack(userId, productId, runId, (current) => {
    for (const page of current.pages) {
      const patch = updates.get(page.key);
      if (!patch) continue;
      page.status = patch.status;
      if (patch.url) page.asset_url = patch.url;
      if (patch.status === "failed") page.error = "生成失败，请重新生成或更换参考图";
      if (page.task_id) syncCandidate(page, page.task_id, patch.url, patch.state);
    }
  });
}

export type GraphicPageQaResult = {
  pack: GraphicPack;
  page: GraphicPage;
  deliverable: ProductionDeliverable;
  report: ImageQaReport;
};

function applyWaiver(report: ImageQaReport | null, userId: number, reason: string): ImageQaReport {
  if (!report) throw httpError("请先运行自动 QA，再人工豁免");
  return {
    ...report,
    status: "waived",
    note: `${report.note}；人工豁免：${reason}`.slice(0, 400),
    waiver: { user_id: userId, reason, at: Math.floor(Date.now() / 1000) },
  };
}

export async function runGraphicPageQa(
  userId: number,
  productId: number,
  input: { run_id: number; page_key: string },
): Promise<GraphicPageQaResult> {
  const pack = await getGraphicPack(userId, productId, input.run_id);
  if (!pack) throw httpError("图文包方案不存在", 404);
  const page = findPage(pack, input.page_key);
  if (!isGraphicImagePage(page)) throw httpError("收尾页由模板排版，无需图片 QA");
  const assetUrl = page.card_url || page.asset_url;
  if (!assetUrl) throw httpError("请先生成并渲染该页卡片，再运行自动 QA");
  const report = await inspectProductionImage({
    userId,
    runId: pack.run_id,
    assetUrl,
    referenceUrl: pack.reference_urls[0] ?? "",
    expectedWidth: page.width,
    expectedHeight: page.height,
  });
  const updated = await mutatePack(userId, productId, pack.run_id, (current) => {
    findPage(current, page.key).qa = report;
  });
  const deliverable = await syncGraphicDeliverable(userId, updated);
  return { pack: updated, page: findPage(updated, page.key), deliverable, report };
}

export async function waiveGraphicPageQa(
  userId: number,
  productId: number,
  input: { run_id: number; page_key: string; reason: string },
): Promise<GraphicPageQaResult> {
  const reason = input.reason.trim().slice(0, 300);
  if (!reason) throw httpError("请填写人工豁免原因");
  const pack = await getGraphicPack(userId, productId, input.run_id);
  if (!pack) throw httpError("图文包方案不存在", 404);
  const page = findPage(pack, input.page_key);
  if (!isGraphicImagePage(page)) throw httpError("收尾页由模板排版，无需图片 QA");
  const waived = applyWaiver(page.qa, userId, reason);
  const updated = await mutatePack(userId, productId, pack.run_id, (current) => {
    findPage(current, page.key).qa = waived;
  });
  const deliverable = await syncGraphicDeliverable(userId, updated);
  return { pack: updated, page: findPage(updated, page.key), deliverable, report: waived };
}

export async function updateGraphicPageContent(
  userId: number,
  productId: number,
  input: {
    run_id: number;
    page_key: string;
    headline?: unknown;
    bullets?: unknown;
    note?: unknown;
  },
): Promise<GraphicPack> {
  return mutatePack(userId, productId, input.run_id, (pack) => {
    const page = findPage(pack, input.page_key);
    if (input.headline !== undefined) {
      page.headline = String(input.headline ?? "").trim().slice(0, 80);
    }
    if (input.bullets !== undefined) {
      page.bullets = (Array.isArray(input.bullets) ? input.bullets : [])
        .map((item) => String(item ?? "").trim().slice(0, 80))
        .filter(Boolean)
        .slice(0, 6);
    }
    if (input.note !== undefined) {
      page.note = String(input.note ?? "").trim().slice(0, 200);
    }
    if (!page.headline && !page.bullets.length) {
      throw httpError("请至少保留一条卡片文字");
    }
    page.card_url = "";
    page.qa = null;
    pack.rendered_at = 0;
  });
}

export async function updateGraphicArticle(
  userId: number,
  productId: number,
  input: {
    run_id: number;
    title?: unknown;
    hook?: unknown;
    body?: unknown;
    tags?: unknown;
    cta?: unknown;
  },
): Promise<GraphicPack> {
  const updated = await mutatePack(userId, productId, input.run_id, (pack) => {
    const next: GraphicArticle = {
      title: String(input.title ?? pack.article.title).trim().slice(0, 40),
      hook: String(input.hook ?? pack.article.hook).trim().slice(0, 160),
      body:
        input.body !== undefined
          ? (Array.isArray(input.body) ? input.body : String(input.body).split(/\n+/))
              .map((item) => String(item ?? "").trim().slice(0, 500))
              .filter(Boolean)
              .slice(0, 6)
          : pack.article.body,
      tags:
        input.tags !== undefined
          ? (Array.isArray(input.tags) ? input.tags : String(input.tags).split(/[,，\s]+/))
              .map((item) => String(item ?? "").trim().replace(/^#+/, "").slice(0, 20))
              .filter(Boolean)
              .map((tag) => `#${tag}`)
              .slice(0, 6)
          : pack.article.tags,
      cta: String(input.cta ?? pack.article.cta).trim().slice(0, 80),
    };
    if (!next.title) throw httpError("长文标题不能为空");
    if (!next.body.length) throw httpError("长文至少保留一段正文");
    pack.article = next;
  });
  if (await fetchArticleDeliverable(userId, updated.run_id)) {
    await syncGraphicDeliverable(userId, updated);
  }
  return updated;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function svgText(
  lines: string[],
  x: number,
  y: number,
  options: { size: number; fill: string; weight?: number; lineHeight: number; anchor?: string },
): string {
  const weight = options.weight ?? 400;
  const anchor = options.anchor ?? "start";
  return lines
    .map(
      (line, index) =>
        `<text x="${x}" y="${Math.round(y + index * options.lineHeight)}" font-family="${FONT_STACK}" font-size="${options.size}" font-weight="${weight}" fill="${options.fill}" text-anchor="${anchor}">${escapeXml(line)}</text>`,
    )
    .join("");
}

function svgDocument(width: number, height: number, body: string): Buffer {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`,
  );
}

function imageCardOverlay(
  page: GraphicPage,
  pack: GraphicPack,
  width: number,
  height: number,
): string {
  const tone = GRAPHIC_PLATFORM_TONE[pack.platform];
  const pad = Math.round(width * 0.075);
  const titleSize = Math.round(width * 0.062);
  const bodySize = Math.round(width * 0.032);
  const noteSize = Math.round(width * 0.026);
  const eyebrowSize = Math.round(width * 0.026);
  const total = pack.pages.length;
  const titleLines = wrapDetailText(page.headline, Math.floor((width - pad * 2) / titleSize), 2);
  const bulletLines = page.bullets
    .slice(0, 2)
    .flatMap((bullet) =>
      wrapDetailText(`· ${bullet}`, Math.floor((width - pad * 2 - bodySize) / bodySize), 1),
    )
    .filter(Boolean);
  const noteLines = wrapDetailText(page.note, Math.floor((width - pad * 2) / noteSize), 1);
  const titleLine = Math.round(titleSize * 1.32);
  const bodyLine = Math.round(bodySize * 1.75);
  const noteLine = Math.round(noteSize * 1.5);

  let cursor = height - pad;
  let body = "";
  if (noteLines.length) {
    cursor -= noteLines.length * noteLine;
    body += svgText(noteLines, pad, cursor + noteSize, {
      size: noteSize,
      fill: "rgba(255,255,255,0.72)",
      lineHeight: noteLine,
    });
    cursor -= 16;
  }
  if (bulletLines.length) {
    cursor -= bulletLines.length * bodyLine;
    body += svgText(bulletLines, pad, cursor + bodySize, {
      size: bodySize,
      fill: "rgba(255,255,255,0.92)",
      lineHeight: bodyLine,
    });
    cursor -= 22;
  }
  cursor -= titleLines.length * titleLine;
  body += svgText(titleLines, pad, cursor + titleSize, {
    size: titleSize,
    fill: "#ffffff",
    weight: 700,
    lineHeight: titleLine,
  });

  let overlay = `<defs><linearGradient id="gTop" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0.52"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient><linearGradient id="gBottom" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.78"/></linearGradient></defs>`;
  overlay += `<rect width="${width}" height="${Math.round(height * 0.22)}" fill="url(#gTop)"/>`;
  overlay += `<rect y="${Math.round(height * 0.5)}" width="${width}" height="${Math.round(height * 0.5)}" fill="url(#gBottom)"/>`;
  overlay += `<rect x="${pad}" y="${pad}" width="${Math.round(width * 0.1)}" height="5" fill="${tone.accent}"/>`;
  overlay += svgText([`${GRAPHIC_KIND_LABELS[page.kind]} · ${tone.label}`], pad, pad + eyebrowSize * 2.2, {
    size: eyebrowSize,
    fill: "#ffffff",
    weight: 600,
    lineHeight: eyebrowSize,
  });
  overlay += svgText([`${page.index + 1} / ${total}`], width - pad, pad + eyebrowSize * 2.2, {
    size: eyebrowSize,
    fill: "rgba(255,255,255,0.88)",
    weight: 600,
    lineHeight: eyebrowSize,
    anchor: "end",
  });
  overlay += body;
  return overlay;
}

function closingCardOverlay(page: GraphicPage, pack: GraphicPack, width: number, height: number): string {
  const tone = GRAPHIC_PLATFORM_TONE[pack.platform];
  const pad = Math.round(width * 0.09);
  const eyebrowSize = Math.round(width * 0.024);
  const titleSize = Math.round(width * 0.058);
  const bodySize = Math.round(width * 0.033);
  const ctaSize = Math.round(width * 0.036);
  const titleLines = wrapDetailText(page.headline, Math.floor((width - pad * 2) / titleSize), 3);
  let body = `<rect width="${width}" height="${height}" fill="${tone.paper}"/>`;
  body += `<rect x="${pad}" y="${pad}" width="${Math.round(width * 0.1)}" height="5" fill="${tone.accent}"/>`;
  body += svgText([`${GRAPHIC_KIND_LABELS.closing} · ${tone.label}`], pad, pad + eyebrowSize * 2.4, {
    size: eyebrowSize,
    fill: tone.accent,
    weight: 700,
    lineHeight: eyebrowSize,
  });
  let cursor = pad + eyebrowSize * 4.2;
  body += svgText(titleLines, pad, cursor + titleSize, {
    size: titleSize,
    fill: "#201d1a",
    weight: 700,
    lineHeight: Math.round(titleSize * 1.4),
  });
  cursor += titleLines.length * titleSize * 1.4 + Math.round(height * 0.04);

  const bulletLines = page.bullets
    .slice(0, 3)
    .flatMap((bullet) => wrapDetailText(`· ${bullet}`, Math.floor((width - pad * 2) / bodySize), 1))
    .filter(Boolean);
  if (bulletLines.length) {
    body += svgText(bulletLines, pad, cursor + bodySize, {
      size: bodySize,
      fill: "#4a443e",
      lineHeight: Math.round(bodySize * 1.9),
    });
    cursor += bulletLines.length * bodySize * 1.9;
  }

  const ctaTop = Math.round(height * 0.72);
  const ctaHeight = Math.round(height * 0.075);
  body += `<rect x="${pad}" y="${ctaTop}" width="${width - pad * 2}" height="${ctaHeight}" rx="${Math.round(ctaHeight / 2)}" fill="${tone.accent}"/>`;
  const ctaText = page.note || tone.cta;
  const ctaLines = wrapDetailText(ctaText, Math.floor((width - pad * 2 - 60) / (ctaSize * 0.62)), 1);
  body += svgText(ctaLines, Math.round(width / 2), ctaTop + Math.round(ctaHeight / 2) + Math.round(ctaSize * 0.35), {
    size: ctaSize,
    fill: "#ffffff",
    weight: 700,
    lineHeight: Math.round(ctaSize * 1.4),
    anchor: "middle",
  });
  body += svgText([`${page.index + 1} / ${pack.pages.length}`], width - pad, pad + eyebrowSize * 2.4, {
    size: eyebrowSize,
    fill: "#8b8279",
    lineHeight: eyebrowSize,
    anchor: "end",
  });
  return body;
}

export async function renderGraphicPack(
  userId: number,
  productId: number,
  input: { run_id: number },
): Promise<GraphicPack> {
  const pack = await getGraphicPack(userId, productId, input.run_id);
  if (!pack) throw httpError("图文包方案不存在", 404);
  const pending = pack.pages.filter((page) => isGraphicImagePage(page) && !page.asset_url);
  if (pending.length) {
    throw httpError(`还有 ${pending.length} 张图片未生成，先生成全部图片再渲染卡片`);
  }

  const width = GRAPHIC_CARD_SPEC.width;
  const height = GRAPHIC_CARD_SPEC.height;
  const cards: { key: string; url: string }[] = [];
  for (const page of pack.pages) {
    let buffer: Buffer;
    if (isGraphicImagePage(page)) {
      const base = await sharp(await loadMediaBuffer(page.asset_url))
        .resize(width, height, { fit: "cover", position: "centre" })
        .png()
        .toBuffer();
      buffer = await sharp(base)
        .composite([{ input: svgDocument(width, height, imageCardOverlay(page, pack, width, height)), top: 0, left: 0 }])
        .jpeg({ quality: 90 })
        .toBuffer();
    } else {
      buffer = await sharp({ create: { width, height, channels: 3, background: "#ffffff" } })
        .composite([{ input: svgDocument(width, height, closingCardOverlay(page, pack, width, height)), top: 0, left: 0 }])
        .jpeg({ quality: 90 })
        .toBuffer();
    }
    const url = await saveUploadedMedia(
      new File(
        [new Uint8Array(buffer)],
        `graphic-${pack.run_id}-${String(page.index + 1).padStart(2, "0")}-${page.kind}.jpg`,
        { type: "image/jpeg" },
      ),
      "product-graphic-pack",
    );
    cards.push({ key: page.key, url });
  }

  const rendered = await mutatePack(userId, productId, pack.run_id, (current) => {
    for (const card of cards) {
      const page = current.pages.find((item) => item.key === card.key);
      if (page) page.card_url = card.url;
    }
    current.rendered_at = Math.floor(Date.now() / 1000);
  });
  if (await fetchArticleDeliverable(userId, rendered.run_id)) {
    await syncGraphicDeliverable(userId, rendered);
  }
  return rendered;
}

function qaPassed(status: string): boolean {
  return status === "passed" || status === "waived";
}

function toDeliverable(row: typeof deliverables.$inferSelect): ProductionDeliverable {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    status: row.status,
    qa_status: row.qaStatus as QaSummaryStatus,
    qa_report:
      row.qaReport && typeof row.qaReport === "object" && !Array.isArray(row.qaReport)
        ? (row.qaReport as Record<string, unknown>)
        : {},
    update_time: seconds(row.updateTime),
  };
}

async function fetchArticleDeliverable(
  userId: number,
  runId: number,
): Promise<typeof deliverables.$inferSelect | null> {
  const [row] = await db
    .select()
    .from(deliverables)
    .where(
      and(
        eq(deliverables.userId, userId),
        eq(deliverables.runId, runId),
        eq(deliverables.type, "article"),
      ),
    )
    .orderBy(desc(deliverables.id))
    .limit(1);
  return row ?? null;
}

export async function getGraphicDeliverable(
  userId: number,
  runId?: number | null,
): Promise<ProductionDeliverable | null> {
  if (!runId) return null;
  const row = await fetchArticleDeliverable(userId, runId);
  return row ? toDeliverable(row) : null;
}

async function syncGraphicDeliverable(
  userId: number,
  pack: GraphicPack,
): Promise<ProductionDeliverable> {
  const imagePages = pack.pages.filter((page) => isGraphicImagePage(page));
  const summary = summarizeQa(imagePages.map((page) => page.qa));
  const items = imagePages
    .filter((page) => page.qa)
    .map((page) => ({ key: page.key, kind: page.kind, role: page.role, qa: page.qa }));
  const assets = pack.pages
    .filter((page) => page.card_url)
    .map((page) => ({ key: page.key, kind: page.kind, role: page.role, url: page.card_url }));
  const tone = GRAPHIC_PLATFORM_TONE[pack.platform];
  const existing = await fetchArticleDeliverable(userId, pack.run_id);
  const status = existing?.status === "ready" && qaPassed(summary.status) ? "ready" : "draft";
  const values = {
    title: `${pack.product_name || "商品"} 图文包（${tone.label}）`,
    spec: {
      recipe: GRAPHIC_PACK_RECIPE,
      platform: pack.platform,
      page_count: pack.pages.length,
      expected_items: pack.pages.length,
      article: pack.article,
      article_mode: pack.article_mode,
    },
    assets,
    channel: channelSpecIdForPlatform(pack.platform, "main"),
    qaStatus: summary.status,
    qaReport: {
      summary,
      items,
      article: pack.article,
      rendered_at: pack.rendered_at,
    },
    status,
    updateTime: new Date(),
  };
  if (existing) {
    const [row] = await db
      .update(deliverables)
      .set(values)
      .where(eq(deliverables.id, existing.id))
      .returning();
    if (!row) throw httpError("成品台账更新失败");
    return toDeliverable(row);
  }
  const [row] = await db
    .insert(deliverables)
    .values({
      userId,
      runId: pack.run_id,
      type: "article",
      meta: { recipe: GRAPHIC_PACK_RECIPE, qa: "auto" },
      ...values,
    })
    .returning();
  if (!row) throw httpError("成品台账写入失败");
  return toDeliverable(row);
}

export async function markGraphicPackReady(
  userId: number,
  productId: number,
  runId: number,
): Promise<ProductionDeliverable> {
  let pack = await getGraphicPack(userId, productId, runId);
  if (!pack) throw httpError("图文包方案不存在", 404);
  if (pack.pages.some((page) => page.status === "generating")) {
    pack = await refreshGraphicPack(userId, productId, runId);
  }
  const missing = pack.pages.filter((page) => !page.card_url);
  if (missing.length) {
    throw httpError(`还有 ${missing.length} 张卡片未渲染，请先生成并渲染全部卡片`);
  }
  const summary = summarizeQa(
    pack.pages.filter((page) => isGraphicImagePage(page)).map((page) => page.qa),
  );
  if (summary.status === "pending") {
    throw httpError("还有图片未完成自动 QA，不能标记为可交付");
  }
  if (!qaPassed(summary.status)) {
    throw httpError("自动 QA 未通过，不能标记为可交付；请处理问题或人工豁免");
  }
  const deliverable = await fetchArticleDeliverable(userId, runId);
  if (!deliverable) throw httpError("请先运行自动 QA");
  const channel = deliverable.channel || channelSpecIdForPlatform(pack.platform, "main");
  const urls = pack.pages.map((page) => page.card_url);
  try {
    const validation = await validateChannelImages({ channel, urls });
    if (!validation.passed) {
      throw httpError(
        `渠道规格不合规（${validation.label}）：${validation.failures.slice(0, 3).join("；")}`.slice(
          0,
          300,
        ),
      );
    }
  } catch (cause) {
    if (cause instanceof Error && "status" in cause) throw cause;
    throw httpError(cause instanceof Error ? cause.message : "渠道规格校验失败");
  }

  const synced = await syncGraphicDeliverable(userId, pack);
  const [row] = await db
    .update(deliverables)
    .set({ status: "ready", updateTime: new Date() })
    .where(eq(deliverables.id, synced.id))
    .returning();
  if (!row) throw httpError("成品台账更新失败");
  return toDeliverable(row);
}

export async function latestGraphicPack(
  userId: number,
  productId: number,
): Promise<GraphicPack | null> {
  const pack = await getGraphicPack(userId, productId);
  if (!pack) return null;
  if (!pack.pages.some((page) => page.status === "generating")) return pack;
  try {
    return await refreshGraphicPack(userId, productId, pack.run_id);
  } catch {
    return pack;
  }
}
