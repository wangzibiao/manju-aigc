import { and, desc, eq } from "drizzle-orm";
import sharp from "sharp";

import { ecommercePlatformById } from "@/lib/ecommerce-visual";
import type { ImageQaReport } from "@/lib/image-qa";
import {
  DETAIL_DEFAULT_SCREENS,
  DETAIL_KIND_LABELS,
  DETAIL_SCREEN_ASPECT,
  DETAIL_SCREEN_SPEC,
  buildDetailScreens,
  isDetailImageScreen,
  normalizeDetailWidth,
  normalizeScreenCount,
  wrapDetailText,
  type DetailCandidate,
  type DetailPage,
  type DetailPlanInput,
  type DetailRender,
  type DetailScreen,
  type DetailSlice,
} from "@/lib/product-detail-pages";
import { resolveGenerationBilling } from "@/server/billing-points";
import { createGeneration, getGenerationStatus } from "@/server/creations";
import { db } from "@/server/db";
import { runs } from "@/server/db/schema";
import { buildEcomPlan } from "@/server/ecom-visual";
import { saveUploadedMedia } from "@/server/media-store";
import { getProduct } from "@/server/products";
import { loadMediaBuffer, productImageReferenceUrls } from "@/server/production/media";
import { loadBillingPoints } from "@/server/workflow-billing";

export const DETAIL_PAGE_RECIPE = "products:detail_page";
export const DETAIL_SCREEN_RECIPE = "products:detail_screen";

const DEFAULT_PLATFORM = "taobao";
const CANDIDATE_LIMIT = 8;

const FONT_STACK =
  "'Microsoft YaHei','PingFang SC','Noto Sans CJK SC','Hiragino Sans GB',sans-serif";
const THEME = {
  ink: "#201d1a",
  accent: "#a4462f",
  muted: "#6f675e",
  paper: "#f7f3ec",
  white: "#ffffff",
};

type DetailOutput = {
  platform: string;
  platform_label: string;
  mode: "skill" | "fallback";
  notice: string;
  style_lock: string;
  product_name: string;
  screens: DetailScreen[];
  reference_urls: string[];
  points_per_image: number;
  renders: DetailRender[];
  request: {
    platform: string;
    screen_count: number;
    style_note: string;
    requirement: string;
    text_mode: "blank" | "model";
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

function toPage(row: typeof runs.$inferSelect): DetailPage {
  const output = (row.output ?? {}) as Partial<DetailOutput>;
  return {
    run_id: row.id,
    product_id: row.productId ?? 0,
    platform: output.platform ?? DEFAULT_PLATFORM,
    platform_label: output.platform_label ?? "",
    mode: output.mode === "skill" ? "skill" : "fallback",
    notice: output.notice ?? "",
    style_lock: output.style_lock ?? "",
    product_name: output.product_name ?? "",
    screen_count: output.screens?.length ?? 0,
    points_per_image: output.points_per_image ?? 0,
    reference_urls: output.reference_urls ?? [],
    screens: (output.screens ?? []).map((screen) => ({ ...screen, qa: screen.qa ?? null })),
    renders: output.renders ?? [],
    create_time: seconds(row.createTime),
  };
}

function pageOutput(page: DetailPage, request: DetailOutput["request"]): DetailOutput {
  return {
    platform: page.platform,
    platform_label: page.platform_label,
    mode: page.mode,
    notice: page.notice,
    style_lock: page.style_lock,
    product_name: page.product_name,
    screens: page.screens,
    reference_urls: page.reference_urls,
    points_per_image: page.points_per_image,
    renders: page.renders,
    request,
  };
}

async function imagePoints(): Promise<number> {
  const points = await loadBillingPoints();
  return Math.max(0, Math.round(points.get("image_generate") ?? 8));
}

export async function planDetailPage(
  userId: number,
  productId: number,
  request: DetailPlanInput = {},
): Promise<DetailPage> {
  const { product } = await getProduct(userId, productId);
  const platform = ecommercePlatformById(text(request.platform, 32) || DEFAULT_PLATFORM);
  const screenCount = normalizeScreenCount(request.screen_count ?? DETAIL_DEFAULT_SCREENS);
  const styleNote = text(request.style_note, 500);
  const requirement = text(request.requirement, 2_000);
  const textMode = request.text_mode === "model" ? "model" : "blank";
  const referenceUrls = await productImageReferenceUrls(userId, productId);
  const payload: DetailOutput["request"] = {
    platform: platform.id,
    screen_count: screenCount,
    style_note: styleNote,
    requirement,
    text_mode: textMode,
  };
  const points = await imagePoints();
  const startedAt = new Date();

  const [row] = await db
    .insert(runs)
    .values({
      userId,
      kind: "tool",
      recipeKey: DETAIL_PAGE_RECIPE,
      recipeVersion: "m1-v1",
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
        platform: platform.id,
      },
      startedAt,
      updateTime: startedAt,
    })
    .returning();
  if (!row) throw httpError("创建详情页方案失败");

  try {
    const { plan } = await buildEcomPlan(
      userId,
      {
        platform: platform.id,
        scope: "detail",
        limit: 5,
        productName: product.title,
        audience: product.audience,
        sellingPoints: product.selling_points.join("；"),
        styleNote,
        requirement: [requirement, product.compliance_note].filter(Boolean).join("；"),
        textMode,
        imageUrls: referenceUrls,
      },
      { runId: row.id },
    );

    const screens = buildDetailScreens(
      plan,
      {
        title: product.title,
        category: product.category,
        brand: product.brand,
        price_band: product.price_band,
        selling_points: product.selling_points,
        audience: product.audience,
        scenes: product.scenes,
        compliance_note: product.compliance_note,
      },
      screenCount,
    );
    const finishedAt = new Date();

    const [updated] = await db
      .update(runs)
      .set({
        status: "succeeded",
        output: {
          platform: plan.platform,
          platform_label: plan.platformLabel,
          mode: plan.mode,
          notice: plan.notice,
          style_lock: plan.styleLock,
          product_name: plan.productName,
          screens,
          reference_urls: referenceUrls,
          points_per_image: points,
          renders: [],
          request: payload,
        } satisfies DetailOutput,
        finishedAt,
        updateTime: finishedAt,
      })
      .where(eq(runs.id, row.id))
      .returning();
    if (!updated) throw httpError("创建详情页方案失败");
    return toPage(updated);
  } catch (cause) {
    const failedAt = new Date();
    await db
      .update(runs)
      .set({
        status: "failed",
        error: (cause instanceof Error ? cause.message : "方案规划失败").slice(0, 4_000),
        finishedAt: failedAt,
        updateTime: failedAt,
      })
      .where(eq(runs.id, row.id))
      .catch(() => undefined);
    throw cause;
  }
}

async function findPageRow(
  userId: number,
  productId: number,
  runId?: number | null,
): Promise<typeof runs.$inferSelect | null> {
  const condition = runId
    ? and(
        eq(runs.id, runId),
        eq(runs.userId, userId),
        eq(runs.productId, productId),
        eq(runs.recipeKey, DETAIL_PAGE_RECIPE),
        eq(runs.status, "succeeded"),
      )
    : and(
        eq(runs.userId, userId),
        eq(runs.productId, productId),
        eq(runs.recipeKey, DETAIL_PAGE_RECIPE),
        eq(runs.status, "succeeded"),
      );
  const [row] = await db.select().from(runs).where(condition).orderBy(desc(runs.id)).limit(1);
  return row ?? null;
}

export async function getDetailPage(
  userId: number,
  productId: number,
  runId?: number | null,
): Promise<DetailPage | null> {
  const row = await findPageRow(userId, productId, runId);
  return row ? toPage(row) : null;
}

async function mutatePage(
  userId: number,
  productId: number,
  runId: number,
  mutate: (page: DetailPage) => void,
): Promise<DetailPage> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(runs)
      .where(
        and(
          eq(runs.id, runId),
          eq(runs.userId, userId),
          eq(runs.productId, productId),
          eq(runs.recipeKey, DETAIL_PAGE_RECIPE),
        ),
      )
      .limit(1)
      .for("update");
    if (!row) throw httpError("详情页方案不存在", 404);
    const page = toPage(row);
    mutate(page);
    const previous = (row.output ?? {}) as Partial<DetailOutput>;
    const request = previous.request ?? {
      platform: page.platform,
      screen_count: page.screen_count,
      style_note: "",
      requirement: "",
      text_mode: "blank" as const,
    };
    await tx
      .update(runs)
      .set({ output: pageOutput(page, request), updateTime: new Date() })
      .where(eq(runs.id, runId));
    return page;
  });
}

function findScreen(page: DetailPage, key: string): DetailScreen {
  const screen = page.screens.find((item) => item.key === key);
  if (!screen) throw httpError("屏幕不存在，请刷新方案", 404);
  return screen;
}

function stateToStatus(state: string): DetailScreen["status"] {
  if (state === "succeeded") return "succeeded";
  if (state === "failed" || state === "canceled") return "failed";
  return "generating";
}

function syncCandidate(screen: DetailScreen, taskId: number, url: string, state: string): void {
  const at = Math.floor(Date.now() / 1000);
  const existing = screen.candidates.find((item) => item.task_id === taskId);
  if (existing) {
    existing.url = url || existing.url;
    existing.state = state;
    return;
  }
  screen.candidates.unshift({ task_id: taskId, url, state, at });
  screen.candidates = screen.candidates.slice(0, CANDIDATE_LIMIT);
}

export async function generateDetailScreen(
  userId: number,
  productId: number,
  input: { run_id: number; screen_key: string; force?: boolean },
): Promise<{
  page: DetailPage;
  screen: DetailScreen;
  task_id: number;
  state: string;
  points: number;
}> {
  const page = await getDetailPage(userId, productId, input.run_id);
  if (!page) throw httpError("详情页方案不存在", 404);
  const screen = findScreen(page, input.screen_key);
  if (!isDetailImageScreen(screen)) throw httpError("该屏幕由模板排版，无需生成图片");
  if (screen.status === "generating" && screen.task_id && !input.force) {
    throw httpError("该屏幕正在生成，请稍候", 409);
  }

  const points = page.points_per_image;
  const resolution = `${DETAIL_SCREEN_SPEC.width}x${DETAIL_SCREEN_SPEC.height}`;
  const billing = await resolveGenerationBilling({
    type: "image",
    scene: "image_generate",
    resolution,
    count: 1,
    remark: `详情页 · ${DETAIL_KIND_LABELS[screen.kind]}`,
  });
  const task = await createGeneration(userId, {
    type: "image",
    prompt: screen.prompt,
    negativePrompt: screen.negative_prompt,
    referenceUrls: page.reference_urls.slice(0, 3),
    options: {
      product_id: productId,
      recipe_key: DETAIL_SCREEN_RECIPE,
      page_run_id: page.run_id,
      screen_key: screen.key,
      aspect_ratio: DETAIL_SCREEN_ASPECT,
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
  const updated = await mutatePage(userId, productId, page.run_id, (current) => {
    const target = findScreen(current, screen.key);
    target.task_id = task.id;
    target.status = stateToStatus(state);
    target.error = "";
    target.qa = null;
    if (assetUrl) target.asset_url = assetUrl;
    syncCandidate(target, task.id, assetUrl, state);
  });

  return {
    page: updated,
    screen: findScreen(updated, screen.key),
    task_id: task.id,
    state,
    points,
  };
}

export async function selectDetailCandidate(
  userId: number,
  productId: number,
  input: { run_id: number; screen_key: string; task_id: number },
): Promise<DetailPage> {
  const page = await getDetailPage(userId, productId, input.run_id);
  if (!page) throw httpError("详情页方案不存在", 404);
  const screen = findScreen(page, input.screen_key);
  const candidate: DetailCandidate | undefined = screen.candidates.find(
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

  return mutatePage(userId, productId, page.run_id, (current) => {
    const target = findScreen(current, screen.key);
    target.asset_url = url;
    target.qa = null;
    if (state === "succeeded") target.status = "succeeded";
    if (state === "failed" || state === "canceled") target.status = "failed";
    syncCandidate(target, candidate.task_id, url, state);
  });
}

export async function refreshDetailPage(
  userId: number,
  productId: number,
  runId: number,
): Promise<DetailPage> {
  const initial = await getDetailPage(userId, productId, runId);
  if (!initial) throw httpError("详情页方案不存在", 404);

  const updates = new Map<string, { status: DetailScreen["status"]; url: string; state: string }>();
  for (const screen of initial.screens) {
    if (!screen.task_id || screen.status !== "generating") continue;
    try {
      const task = await getGenerationStatus(userId, "image", String(screen.task_id));
      const url = Array.isArray(task.assets) ? task.assets[0]?.url ?? "" : "";
      updates.set(screen.key, { status: stateToStatus(task.state), url, state: task.state });
    } catch {
      // 任务已被删除或查询失败时保持现状，等待下一次刷新
    }
  }
  if (!updates.size) return initial;

  return mutatePage(userId, productId, runId, (current) => {
    for (const screen of current.screens) {
      const patch = updates.get(screen.key);
      if (!patch) continue;
      screen.status = patch.status;
      if (patch.url) screen.asset_url = patch.url;
      if (patch.status === "failed") screen.error = "生成失败，请重新生成或更换参考图";
      if (screen.task_id) syncCandidate(screen, screen.task_id, patch.url, patch.state);
    }
  });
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
): { svg: string; endY: number } {
  const weight = options.weight ?? 400;
  const anchor = options.anchor ?? "start";
  const body = lines
    .map(
      (line, index) =>
        `<text x="${x}" y="${Math.round(y + index * options.lineHeight)}" font-family="${FONT_STACK}" font-size="${options.size}" font-weight="${weight}" fill="${options.fill}" text-anchor="${anchor}">${escapeXml(line)}</text>`,
    )
    .join("");
  return { svg: body, endY: y + Math.max(0, lines.length - 1) * options.lineHeight };
}

function imageTileSvg(
  screen: DetailScreen,
  width: number,
  height: number,
  total: number,
): string {
  const pad = Math.round(width * 0.075);
  const eyebrowSize = Math.round(width * 0.023);
  const titleSize = Math.round(width * 0.055);
  const bodySize = Math.round(width * 0.031);
  const noteSize = Math.round(width * 0.025);
  const titleUnits = Math.floor((width - pad * 2) / titleSize);
  const bodyUnits = Math.floor((width - pad * 2 - bodySize) / bodySize);
  const noteUnits = Math.floor((width - pad * 2) / noteSize);

  let cursor = pad + eyebrowSize;
  let svg = `<defs><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0.62"/><stop offset="0.55" stop-color="#000" stop-opacity="0.2"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient></defs>`;
  svg += `<rect width="${width}" height="${Math.round(height * 0.66)}" fill="url(#shade)"/>`;
  svg += `<rect x="${pad}" y="${pad}" width="${Math.round(width * 0.06)}" height="4" fill="${THEME.accent}"/>`;
  const eyebrow = svgText(
    [`${DETAIL_KIND_LABELS[screen.kind]} · ${screen.role}`],
    pad,
    cursor + eyebrowSize,
    { size: eyebrowSize, fill: THEME.white, weight: 600, lineHeight: eyebrowSize },
  );
  svg += eyebrow.svg;
  cursor += eyebrowSize * 1.8 + 10;

  const titleLines = wrapDetailText(screen.headline, titleUnits, 2);
  const title = svgText(titleLines, pad, cursor + titleSize, {
    size: titleSize,
    fill: THEME.white,
    weight: 700,
    lineHeight: Math.round(titleSize * 1.35),
  });
  svg += title.svg;
  cursor += titleLines.length * titleSize * 1.35 + 14;

  const bulletLines = screen.bullets
    .slice(0, 3)
    .flatMap((bullet) => wrapDetailText(`· ${bullet}`, bodyUnits, 1))
    .filter(Boolean);
  if (bulletLines.length) {
    const bullets = svgText(bulletLines, pad + Math.round(bodySize * 0.4), cursor + bodySize, {
      size: bodySize,
      fill: "rgba(255,255,255,0.92)",
      lineHeight: Math.round(bodySize * 1.6),
    });
    svg += bullets.svg;
    cursor += bulletLines.length * bodySize * 1.6 + 10;
  }

  if (screen.note) {
    const noteLines = wrapDetailText(screen.note, noteUnits, 2);
    const note = svgText(noteLines, pad, cursor + noteSize, {
      size: noteSize,
      fill: "rgba(255,255,255,0.78)",
      lineHeight: Math.round(noteSize * 1.55),
    });
    svg += note.svg;
  }

  const badge = svgText([`${screen.index + 1} / ${total}`], width - pad, pad + eyebrowSize, {
    size: eyebrowSize,
    fill: "rgba(255,255,255,0.85)",
    weight: 600,
    lineHeight: eyebrowSize,
    anchor: "end",
  });
  svg += badge.svg;
  return svg;
}

function textTileSvg(
  screen: DetailScreen,
  width: number,
  height: number,
  total: number,
): string {
  const pad = Math.round(width * 0.075);
  const eyebrowSize = Math.round(width * 0.022);
  const titleSize = Math.round(width * 0.045);
  const bodySize = Math.round(width * 0.029);
  const noteSize = Math.round(width * 0.024);
  const titleUnits = Math.floor((width - pad * 2) / titleSize);
  const bodyUnits = Math.floor((width - pad * 2 - bodySize * 2) / bodySize);
  const noteUnits = Math.floor((width - pad * 2) / noteSize);

  let svg = `<rect width="${width}" height="${height}" fill="${THEME.paper}"/>`;
  svg += `<rect x="${pad}" y="${pad}" width="${Math.round(width * 0.06)}" height="4" fill="${THEME.accent}"/>`;
  let cursor = pad + eyebrowSize;
  const eyebrow = svgText([DETAIL_KIND_LABELS[screen.kind]], pad, cursor + eyebrowSize, {
    size: eyebrowSize,
    fill: THEME.accent,
    weight: 700,
    lineHeight: eyebrowSize,
  });
  svg += eyebrow.svg;
  cursor += eyebrowSize * 2.1 + 6;

  const titleLines = wrapDetailText(screen.headline, titleUnits, 2);
  const title = svgText(titleLines, pad, cursor + titleSize, {
    size: titleSize,
    fill: THEME.ink,
    weight: 700,
    lineHeight: Math.round(titleSize * 1.35),
  });
  svg += title.svg;
  cursor += titleLines.length * titleSize * 1.35 + Math.round(width * 0.022);
  svg += `<rect x="${pad}" y="${Math.round(cursor)}" width="${Math.round(width * 0.12)}" height="3" fill="${THEME.accent}"/>`;
  cursor += Math.round(width * 0.024);

  if (screen.rows.length) {
    const labelX = pad;
    const valueX = pad + Math.round(bodySize * 4.1);
    const valueUnits = Math.floor((width - valueX - pad) / bodySize);
    for (const row of screen.rows) {
      const label = svgText([row.label], labelX, cursor + bodySize, {
        size: bodySize,
        fill: THEME.accent,
        weight: 700,
        lineHeight: bodySize,
      });
      const value = svgText(wrapDetailText(row.value, valueUnits, 1), valueX, cursor + bodySize, {
        size: bodySize,
        fill: THEME.ink,
        lineHeight: bodySize,
      });
      svg += label.svg + value.svg;
      cursor += bodySize * 1.75;
    }
  }

  if (screen.bullets.length) {
    for (const bullet of screen.bullets) {
      const lines = wrapDetailText(bullet, bodyUnits, 2);
      if (!lines.length) continue;
      svg += `<circle cx="${pad + 4}" cy="${Math.round(cursor + bodySize * 0.55)}" r="3" fill="${THEME.accent}"/>`;
      const block = svgText(lines, pad + Math.round(bodySize * 0.9), cursor + bodySize, {
        size: bodySize,
        fill: THEME.ink,
        lineHeight: Math.round(bodySize * 1.55),
      });
      svg += block.svg;
      cursor += lines.length * bodySize * 1.55 + bodySize * 0.35;
    }
  }

  if (screen.note) {
    const noteLines = wrapDetailText(screen.note, noteUnits, 2);
    const noteY = height - pad - (noteLines.length - 1) * noteSize * 1.45;
    const note = svgText(noteLines, pad, noteY, {
      size: noteSize,
      fill: THEME.muted,
      lineHeight: Math.round(noteSize * 1.45),
    });
    svg += note.svg;
  }

  const badge = svgText([`${screen.index + 1} / ${total}`], width - pad, pad + noteSize, {
    size: noteSize,
    fill: THEME.muted,
    lineHeight: noteSize,
    anchor: "end",
  });
  svg += badge.svg;
  return svg;
}

function svgDocument(width: number, height: number, body: string): Buffer {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`,
  );
}

export async function setDetailScreenQa(
  userId: number,
  productId: number,
  runId: number,
  screenKey: string,
  qa: ImageQaReport | null,
): Promise<DetailPage> {
  return mutatePage(userId, productId, runId, (current) => {
    findScreen(current, screenKey).qa = qa;
  });
}

function trimmedList(value: unknown, limit: number, maxLength: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => String(item ?? "").trim().slice(0, maxLength))
    .filter(Boolean)
    .slice(0, limit);
}

export type DetailScreenContentInput = {
  run_id: number;
  screen_key: string;
  headline?: unknown;
  bullets?: unknown;
  rows?: unknown;
  note?: unknown;
};

export async function updateDetailScreenContent(
  userId: number,
  productId: number,
  input: DetailScreenContentInput,
): Promise<DetailPage> {
  return mutatePage(userId, productId, input.run_id, (page) => {
    const screen = findScreen(page, input.screen_key);
    if (isDetailImageScreen(screen)) throw httpError("图片屏文案由生成结果决定，仅模板文字屏可编辑");
    if (input.headline !== undefined) {
      screen.headline = String(input.headline ?? "").trim().slice(0, 120);
    }
    if (input.bullets !== undefined) {
      screen.bullets = trimmedList(input.bullets, 8, 80);
    }
    if (input.rows !== undefined) {
      screen.rows = (Array.isArray(input.rows) ? input.rows : [])
        .map((item) => (item && typeof item === "object" ? (item as Record<string, unknown>) : {}))
        .map((item) => ({
          label: String(item.label ?? "").trim().slice(0, 24),
          value: String(item.value ?? "").trim().slice(0, 60),
        }))
        .filter((row) => row.label || row.value)
        .slice(0, 12);
    }
    if (input.note !== undefined) {
      screen.note = String(input.note ?? "").trim().slice(0, 300);
    }
    if (!screen.headline && !screen.bullets.length && !screen.rows.length) {
      throw httpError("请至少保留一条文字内容");
    }
    page.renders = [];
  });
}

export async function moveDetailScreen(
  userId: number,
  productId: number,
  input: { run_id: number; screen_key: string; direction: "up" | "down" },
): Promise<DetailPage> {
  return mutatePage(userId, productId, input.run_id, (page) => {
    const index = page.screens.findIndex((item) => item.key === input.screen_key);
    if (index < 0) throw httpError("屏幕不存在，请刷新方案", 404);
    const target = input.direction === "up" ? index - 1 : index + 1;
    if (target < 0 || target >= page.screens.length) throw httpError("已经到边界，无法再移动");
    const [screen] = page.screens.splice(index, 1);
    page.screens.splice(target, 0, screen!);
    page.screens.forEach((item, order) => {
      item.index = order;
    });
    page.renders = [];
  });
}

export async function renderDetailPage(
  userId: number,
  productId: number,
  input: { run_id: number; width?: unknown },
): Promise<DetailPage> {
  const page = await getDetailPage(userId, productId, input.run_id);
  if (!page) throw httpError("详情页方案不存在", 404);
  const width = normalizeDetailWidth(input.width);
  const pending = page.screens.filter((screen) => isDetailImageScreen(screen) && !screen.asset_url);
  if (pending.length) {
    throw httpError(`还有 ${pending.length} 张图片未生成，请先生成全部图片再渲染长图`);
  }

  const total = page.screens.length;
  const tiles: { screen: DetailScreen; height: number; top: number }[] = [];
  let cursor = 0;
  for (const screen of page.screens) {
    const height = isDetailImageScreen(screen) ? Math.round((width * 4) / 3) : Math.round(width * 0.8);
    tiles.push({ screen, height, top: cursor });
    cursor += height;
  }
  const totalHeight = cursor;

  const imageInputs: { input: Buffer; top: number; left: number }[] = [];
  const overlays: string[] = [];
  for (const tile of tiles) {
    if (isDetailImageScreen(tile.screen)) {
      const base = await sharp(await loadMediaBuffer(tile.screen.asset_url))
        .resize(width, tile.height, { fit: "cover", position: "centre" })
        .png()
        .toBuffer();
      imageInputs.push({ input: base, top: tile.top, left: 0 });
      overlays.push(
        `<g transform="translate(0,${tile.top})">${imageTileSvg(tile.screen, width, tile.height, total)}</g>`,
      );
    } else {
      overlays.push(
        `<g transform="translate(0,${tile.top})">${textTileSvg(tile.screen, width, tile.height, total)}</g>`,
      );
    }
  }

  const longBuffer = await sharp({
    create: { width, height: totalHeight, channels: 3, background: THEME.white },
  })
    .composite([
      ...imageInputs,
      { input: svgDocument(width, totalHeight, overlays.join("")), top: 0, left: 0 },
    ])
    .jpeg({ quality: 88 })
    .toBuffer();

  const longUrl = await saveUploadedMedia(
    new File([new Uint8Array(longBuffer)], `detail-${page.run_id}-${width}-full.jpg`, {
      type: "image/jpeg",
    }),
    "product-detail",
  );

  const slices: DetailSlice[] = [];
  for (const tile of tiles) {
    const buffer = await sharp(longBuffer)
      .extract({ left: 0, top: tile.top, width, height: tile.height })
      .jpeg({ quality: 92 })
      .toBuffer();
    const url = await saveUploadedMedia(
      new File(
        [new Uint8Array(buffer)],
        `detail-${page.run_id}-${width}-${String(tile.screen.index + 1).padStart(2, "0")}-${tile.screen.kind}.jpg`,
        { type: "image/jpeg" },
      ),
      "product-detail",
    );
    slices.push({
      index: tile.screen.index,
      kind: tile.screen.kind,
      url,
      width,
      height: tile.height,
    });
  }

  const render: DetailRender = {
    width,
    url: longUrl,
    height: totalHeight,
    slices,
    rendered_at: Math.floor(Date.now() / 1000),
  };
  return mutatePage(userId, productId, page.run_id, (current) => {
    current.renders = [render, ...current.renders.filter((item) => item.width !== width)];
  });
}

export async function latestDetailPage(
  userId: number,
  productId: number,
): Promise<DetailPage | null> {
  const page = await getDetailPage(userId, productId);
  if (!page) return null;
  if (!page.screens.some((screen) => screen.status === "generating")) return page;
  try {
    return await refreshDetailPage(userId, productId, page.run_id);
  } catch {
    return page;
  }
}
