import { and, desc, eq } from "drizzle-orm";
import sharp from "sharp";

import type { ImageQaReport } from "@/lib/image-qa";

import {
  ASPECT_SPECS,
  MAIN_IMAGE_ASPECTS,
  aspectSequence,
  normalizeAspect,
  normalizeShotCount,
  shotPromptForAspect,
  variantPromptForShot,
  type MainImageAspect,
  type MainImageCrop,
  type MainImageGenerationTrace,
  type MainImageScreen,
  type MainImageShot,
  type MainImageSuite,
} from "@/lib/product-main-images";
import {
  ecommercePlatformById,
  type EcomPlan,
  type EcomPlanItem,
  type EcomPlanningTrace,
} from "@/lib/ecommerce-visual";
import { chatCompletion, optionalScene, parseJsonLoose } from "@/server/ai";
import { resolveGenerationBilling } from "@/server/billing-points";
import { createGeneration, getGenerationStatus } from "@/server/creations";
import { db } from "@/server/db";
import { runs } from "@/server/db/schema";
import { buildEcomPlan } from "@/server/ecom-visual";
import { saveUploadedMedia } from "@/server/media-store";
import { getProduct } from "@/server/products";
import { loadMediaBuffer, productImageReferenceUrls } from "@/server/production/media";
import { absoluteMediaUrls } from "@/server/storage";
import { loadBillingPoints } from "@/server/workflow-billing";

export const MAIN_IMAGE_SUITE_RECIPE = "products:main_image_suite";
export const MAIN_IMAGE_SHOT_RECIPE = "products:main_image_shot";

const DEFAULT_PLATFORM = "taobao";
const CANDIDATE_LIMIT = 8;
const MAX_SCREEN_NOTE = 600;

export type MainImagePlanRequest = {
  platform?: unknown;
  shot_count?: unknown;
  style_note?: unknown;
  requirement?: unknown;
  text_mode?: unknown;
};

type SuiteOutput = {
  platform: string;
  platform_label: string;
  mode: "skill" | "fallback";
  notice: string;
  style_lock: string;
  product_name: string;
  shots: MainImageShot[];
  reference_urls: string[];
  planning_trace?: EcomPlanningTrace;
  points_per_shot: number;
  request: {
    platform: string;
    shot_count: number;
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

function toSuite(row: typeof runs.$inferSelect): MainImageSuite {
  const output = (row.output ?? {}) as Partial<SuiteOutput>;
  return {
    run_id: row.id,
    product_id: row.productId ?? 0,
    platform: output.platform ?? DEFAULT_PLATFORM,
    platform_label: output.platform_label ?? "",
    mode: output.mode === "skill" ? "skill" : "fallback",
    notice: output.notice ?? "",
    style_lock: output.style_lock ?? "",
    product_name: output.product_name ?? "",
    shot_count: output.shots?.length ?? 0,
    points_per_shot: output.points_per_shot ?? 0,
    reference_urls: output.reference_urls ?? [],
    planning_trace: output.planning_trace,
    shots: (output.shots ?? []).map((shot) => ({ ...shot, qa: shot.qa ?? null })),
    create_time: seconds(row.createTime),
  };
}

function suiteOutput(suite: MainImageSuite, request: SuiteOutput["request"]): SuiteOutput {
  return {
    platform: suite.platform,
    platform_label: suite.platform_label,
    mode: suite.mode,
    notice: suite.notice,
    style_lock: suite.style_lock,
    product_name: suite.product_name,
    shots: suite.shots,
    reference_urls: suite.reference_urls,
    planning_trace: suite.planning_trace,
    points_per_shot: suite.points_per_shot,
    request,
  };
}

/** 复用电商方案生成 5 张基础卡片，需要 6–9 张时按角色循环补变体。 */
export function buildMainImageShots(
  plan: EcomPlan,
  firstAspect: MainImageAspect,
  count: number,
): MainImageShot[] {
  const items = plan.items.filter((item) => item.prompt.trim());
  if (!items.length) throw httpError("方案没有可用的画面提示词");
  const total = normalizeShotCount(count);
  const aspects = aspectSequence(firstAspect, total);
  const shots: MainImageShot[] = [];
  for (let index = 0; index < total; index += 1) {
    const base: EcomPlanItem = items[index % items.length];
    const aspect = aspects[index] ?? normalizeAspect(plan.items[0]?.aspectRatio);
    const spec = ASPECT_SPECS[aspect];
    const round = Math.floor(index / items.length) + 1;
    const prompt = shotPromptForAspect(
      round > 1 ? variantPromptForShot(base.prompt, round - 1) : base.prompt,
      aspect,
    );
    shots.push({
      key: round > 1 ? `${base.id}-v${index + 1}` : base.id,
      index,
      role: base.role,
      title: round > 1 ? `${base.title} · 变体 ${round - 1}` : base.title,
      task: base.task,
      prompt,
      negative_prompt: base.negativePrompt,
      aspect_ratio: aspect,
      width: spec.width,
      height: spec.height,
      status: "pending",
      task_id: null,
      generation_trace: null,
      asset_url: "",
      error: "",
      screen: null,
      crops: [],
      candidates: [],
      qa: null,
    });
  }
  return shots;
}

async function shotPoints(): Promise<number> {
  const points = await loadBillingPoints();
  return Math.max(0, Math.round(points.get("image_generate") ?? 8));
}

export async function planMainImageSuite(
  userId: number,
  productId: number,
  request: MainImagePlanRequest = {},
): Promise<MainImageSuite> {
  const { product } = await getProduct(userId, productId);
  const platform = ecommercePlatformById(text(request.platform, 32) || DEFAULT_PLATFORM);
  const shotCount = normalizeShotCount(request.shot_count ?? 5);
  const styleNote = text(request.style_note, 500);
  const requirement = text(request.requirement, 2_000);
  const textMode = request.text_mode === "model" ? "model" : "blank";
  const referenceUrls = await productImageReferenceUrls(userId, productId);
  const requestSnapshot: SuiteOutput["request"] = {
    platform: platform.id,
    shot_count: shotCount,
    style_note: styleNote,
    requirement,
    text_mode: textMode,
  };
  const startedAt = new Date();

  const [row] = await db
    .insert(runs)
    .values({
      userId,
      kind: "tool",
      recipeKey: MAIN_IMAGE_SUITE_RECIPE,
      recipeVersion: "m1-v1",
      status: "running",
      estimatePoints: 0,
      actualPoints: 0,
      productId,
      inputs: {
        request: requestSnapshot,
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
  if (!row) throw httpError("创建主图方案失败");

  try {
    const { plan, planningTrace } = await buildEcomPlan(
      userId,
      {
        platform: platform.id,
        scope: "main",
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

    const firstAspect = normalizeAspect(platform.mainAspect);
    const shots = buildMainImageShots(plan, firstAspect, shotCount);
    const points = await shotPoints();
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
          shots,
          reference_urls: referenceUrls,
          planning_trace: planningTrace,
          points_per_shot: points,
          request: { ...requestSnapshot, platform: plan.platform },
        },
        finishedAt,
        updateTime: finishedAt,
      })
      .where(eq(runs.id, row.id))
      .returning();
    if (!updated) throw httpError("创建主图方案失败");
    return toSuite(updated);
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

async function findSuiteRow(
  userId: number,
  productId: number,
  runId?: number | null,
): Promise<typeof runs.$inferSelect | null> {
  const condition = runId
    ? and(
        eq(runs.id, runId),
        eq(runs.userId, userId),
        eq(runs.productId, productId),
        eq(runs.recipeKey, MAIN_IMAGE_SUITE_RECIPE),
        eq(runs.status, "succeeded"),
      )
    : and(
        eq(runs.userId, userId),
        eq(runs.productId, productId),
        eq(runs.recipeKey, MAIN_IMAGE_SUITE_RECIPE),
        eq(runs.status, "succeeded"),
      );
  const [row] = await db.select().from(runs).where(condition).orderBy(desc(runs.id)).limit(1);
  return row ?? null;
}

export async function getMainImageSuite(
  userId: number,
  productId: number,
  runId?: number | null,
): Promise<MainImageSuite | null> {
  const row = await findSuiteRow(userId, productId, runId);
  return row ? toSuite(row) : null;
}

async function mutateSuite(
  userId: number,
  productId: number,
  runId: number,
  mutate: (suite: MainImageSuite) => void,
): Promise<MainImageSuite> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(runs)
      .where(
        and(
          eq(runs.id, runId),
          eq(runs.userId, userId),
          eq(runs.productId, productId),
          eq(runs.recipeKey, MAIN_IMAGE_SUITE_RECIPE),
        ),
      )
      .limit(1)
      .for("update");
    if (!row) throw httpError("主图方案不存在", 404);
    const suite = toSuite(row);
    mutate(suite);
    const previous = (row.output ?? {}) as Partial<SuiteOutput>;
    const request = previous.request ?? {
      platform: suite.platform,
      shot_count: suite.shot_count,
      style_note: "",
      requirement: "",
      text_mode: "blank" as const,
    };
    await tx
      .update(runs)
      .set({ output: suiteOutput(suite, request), updateTime: new Date() })
      .where(eq(runs.id, runId));
    return suite;
  });
}

function findShot(suite: MainImageSuite, key: string): MainImageShot {
  const shot = suite.shots.find((item) => item.key === key);
  if (!shot) throw httpError("镜头不存在，请刷新方案", 404);
  return shot;
}

function stateToStatus(state: string): MainImageShot["status"] {
  if (state === "succeeded") return "succeeded";
  if (state === "failed" || state === "canceled") return "failed";
  return "generating";
}

function syncCandidate(shot: MainImageShot, taskId: number, url: string, state: string): void {
  const at = Math.floor(Date.now() / 1000);
  const existing = shot.candidates.find((item) => item.task_id === taskId);
  if (existing) {
    existing.url = url || existing.url;
    existing.state = state;
    return;
  }
  shot.candidates.unshift({ task_id: taskId, url, state, at });
  shot.candidates = shot.candidates.slice(0, CANDIDATE_LIMIT);
}

export async function generateMainImageShot(
  userId: number,
  productId: number,
  input: { run_id: number; shot_key: string; force?: boolean },
): Promise<{ suite: MainImageSuite; shot: MainImageShot; task_id: number; state: string; points: number }> {
  const suite = await getMainImageSuite(userId, productId, input.run_id);
  if (!suite) throw httpError("主图方案不存在", 404);
  const shot = findShot(suite, input.shot_key);
  if (shot.status === "generating" && shot.task_id && !input.force) {
    throw httpError("该镜头正在生成，请稍候", 409);
  }

  const points = suite.points_per_shot;
  const resolution = `${shot.width}x${shot.height}`;
  const billing = await resolveGenerationBilling({
    type: "image",
    scene: "image_generate",
    resolution,
    count: 1,
    remark: `主图套装 · ${shot.role}`,
  });
  const task = await createGeneration(userId, {
    type: "image",
    prompt: shot.prompt,
    negativePrompt: shot.negative_prompt,
    referenceUrls: suite.reference_urls.slice(0, 3),
    options: {
      product_id: productId,
      recipe_key: MAIN_IMAGE_SHOT_RECIPE,
      suite_run_id: suite.run_id,
      shot_key: shot.key,
      aspect_ratio: shot.aspect_ratio,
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
  const generationTrace: MainImageGenerationTrace = {
    task_id: task.id,
    state,
    provider: task.provider,
    api_config_id: task.api_config_id,
    api_config_name: task.api_config_name,
    api_vendor: task.api_vendor,
    protocol: task.protocol,
    model: task.model,
    prompt: task.prompt,
    negative_prompt: shot.negative_prompt,
    reference_urls: task.reference_urls,
    options: task.options,
  };
  const autoCrop =
    assetUrl && state === "succeeded" ? await autoCropToTarget(shot, assetUrl) : null;
  const updated = await mutateSuite(userId, productId, suite.run_id, (current) => {
    const target = findShot(current, shot.key);
    target.task_id = task.id;
    target.generation_trace = generationTrace;
    target.status = stateToStatus(state);
    target.error = "";
    target.screen = null;
    target.crops = autoCrop ? [autoCrop] : [];
    target.qa = null;
    if (assetUrl) target.asset_url = assetUrl;
    syncCandidate(target, task.id, assetUrl, state);
  });

  return { suite: updated, shot: findShot(updated, shot.key), task_id: task.id, state, points };
}

export async function selectMainImageCandidate(
  userId: number,
  productId: number,
  input: { run_id: number; shot_key: string; task_id: number },
): Promise<MainImageSuite> {
  const suite = await getMainImageSuite(userId, productId, input.run_id);
  if (!suite) throw httpError("主图方案不存在", 404);
  const shot = findShot(suite, input.shot_key);
  const candidate = shot.candidates.find((item) => item.task_id === input.task_id);
  if (!candidate) throw httpError("候选图不存在", 404);

  let url = candidate.url;
  let state = candidate.state;
  if (!url) {
    const task = await getGenerationStatus(userId, "image", String(candidate.task_id));
    state = task.state;
    url = Array.isArray(task.assets) ? task.assets[0]?.url ?? "" : "";
  }

  const autoCrop = state === "succeeded" && url ? await autoCropToTarget(shot, url) : null;
  return mutateSuite(userId, productId, suite.run_id, (current) => {
    const target = findShot(current, shot.key);
    target.asset_url = url;
    target.qa = null;
    target.crops = autoCrop ? [autoCrop] : [];
    if (state === "succeeded") target.status = "succeeded";
    if (state === "failed" || state === "canceled") target.status = "failed";
    syncCandidate(target, candidate.task_id, url, state);
  });
}

export async function refreshMainImageSuite(
  userId: number,
  productId: number,
  runId: number,
): Promise<MainImageSuite> {
  const initial = await getMainImageSuite(userId, productId, runId);
  if (!initial) throw httpError("主图方案不存在", 404);

  const updates = new Map<
    string,
    {
      status: MainImageShot["status"];
      url: string;
      state: string;
      crop: MainImageCrop | null;
    }
  >();
  for (const shot of initial.shots) {
    if (!shot.task_id || shot.status !== "generating") continue;
    try {
      const task = await getGenerationStatus(userId, "image", String(shot.task_id));
      const url = Array.isArray(task.assets) ? task.assets[0]?.url ?? "" : "";
      const status = stateToStatus(task.state);
      const crop = status === "succeeded" && url ? await autoCropToTarget(shot, url) : null;
      updates.set(shot.key, { status, url, state: task.state, crop });
    } catch {
      // 任务已被删除或查询失败时保持现状，等待下一次刷新
    }
  }
  if (!updates.size) return initial;

  return mutateSuite(userId, productId, runId, (current) => {
    for (const shot of current.shots) {
      const patch = updates.get(shot.key);
      if (!patch) continue;
      shot.status = patch.status;
      if (shot.generation_trace) shot.generation_trace.state = patch.state;
      if (patch.url) shot.asset_url = patch.url;
      if (patch.status === "failed") shot.error = "生成失败，请重新生成或更换参考图";
      if (patch.crop) {
        const index = shot.crops.findIndex((item) => item.ratio === patch.crop!.ratio);
        if (index >= 0) shot.crops[index] = patch.crop;
        else shot.crops.push(patch.crop);
      }
      if (shot.task_id) syncCandidate(shot, shot.task_id, patch.url, patch.state);
    }
  });
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function screenFromModel(data: Record<string, unknown>): MainImageScreen {
  const rawScore = Number(data.score ?? data.consistency ?? data.similarity);
  const score = Number.isFinite(rawScore) ? Math.max(0, Math.min(100, Math.round(rawScore))) : null;
  const issues = Array.isArray(data.issues)
    ? data.issues.filter((item): item is string => typeof item === "string" && item.trim().length > 0).slice(0, 6)
    : [];
  const note = text(data.note ?? data.summary ?? data.reason, 300) || issues.join("；");
  const explicitFalse = data.consistent === false || data.is_consistent === false;
  const warn = explicitFalse || (score !== null && score < 60);
  return {
    status: warn ? "warn" : "passed",
    score,
    note: (note || (warn ? "商品身份或风格存在明显偏差" : "商品身份与风格基本一致")).slice(0, MAX_SCREEN_NOTE),
    checked_at: Math.floor(Date.now() / 1000),
  };
}

export async function screenMainImageShot(
  userId: number,
  productId: number,
  input: { run_id: number; shot_key: string },
): Promise<MainImageSuite> {
  const suite = await getMainImageSuite(userId, productId, input.run_id);
  if (!suite) throw httpError("主图方案不存在", 404);
  const shot = findShot(suite, input.shot_key);
  if (!shot.asset_url) throw httpError("请先生成该镜头图片");
  const reference = suite.reference_urls[0];
  if (!reference) {
    return mutateSuite(userId, productId, suite.run_id, (current) => {
      findShot(current, shot.key).screen = {
        status: "skipped",
        score: null,
        note: "缺少商品参考图，无法比对一致性",
        checked_at: Math.floor(Date.now() / 1000),
      };
    });
  }

  const [generatedPublic] = await absoluteMediaUrls([shot.asset_url]);
  let screen: MainImageScreen;
  try {
    const result = await optionalScene(
      "vision_analyze",
      async (config, report) => {
        const raw = await chatCompletion(
          config,
          [
            { role: "system", content: "你是电商视觉质检助手，只输出 JSON，不要输出 Markdown。" },
            {
              role: "user",
              content: [
                {
                  type: "text",
                  text:
                    "第一张是商家提供的商品原始素材，第二张是 AI 生成的主图。请判断生成图是否保持同一商品的款式、颜色、材质、结构与数量，" +
                    "以及背景/光线风格是否协调。只输出 JSON：{\"consistent\": true/false, \"score\": 0-100, \"issues\": [\"问题\"], \"note\": \"一句话结论\"}。",
                },
                { type: "image_url", image_url: { url: reference } },
                { type: "image_url", image_url: { url: generatedPublic } },
              ],
            },
          ],
          { json: true, temperature: 0.1, onUsage: report },
        );
        const parsed = parseJsonLoose(raw);
        return recordOf(parsed);
      },
      { userId, capability: "vision.analyze", runId: suite.run_id },
    );
    screen = result
      ? screenFromModel(result)
      : {
          status: "skipped",
          score: null,
          note: "未配置视觉模型，一致性筛选已跳过",
          checked_at: Math.floor(Date.now() / 1000),
        };
  } catch (cause) {
    screen = {
      status: "failed",
      score: null,
      note: cause instanceof Error ? cause.message.slice(0, 300) : "一致性检查失败",
      checked_at: Math.floor(Date.now() / 1000),
    };
  }

  return mutateSuite(userId, productId, suite.run_id, (current) => {
    findShot(current, shot.key).screen = screen;
  });
}

function normalizeRatios(value: unknown): MainImageAspect[] {
  if (!Array.isArray(value) || !value.length) return [...MAIN_IMAGE_ASPECTS];
  const ratios = value
    .filter((item): item is string => typeof item === "string")
    .map((item) => normalizeAspect(item))
    .filter((item, index, list) => list.indexOf(item) === index);
  return ratios.length ? ratios : [...MAIN_IMAGE_ASPECTS];
}

async function makeSpecCrop(
  source: Buffer,
  ratio: MainImageAspect,
  fileName: string,
): Promise<MainImageCrop> {
  const spec = ASPECT_SPECS[ratio];
  const output = await sharp(source)
    .resize(spec.width, spec.height, { fit: "cover", position: "centre" })
    .jpeg({ quality: 90 })
    .toBuffer();
  const url = await saveUploadedMedia(
    new File([new Uint8Array(output)], fileName, { type: "image/jpeg" }),
    "product-main",
  );
  return { ratio, url, width: spec.width, height: spec.height };
}

/** 供应商输出与目标规格不一致时，自动裁切到目标宽高作为交付图。 */
async function autoCropToTarget(
  shot: MainImageShot,
  sourceUrl: string,
): Promise<MainImageCrop | null> {
  try {
    const buffer = await loadMediaBuffer(sourceUrl);
    const meta = await sharp(buffer).metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    const spec = ASPECT_SPECS[shot.aspect_ratio];
    if (!width || !height) return null;
    if (width === spec.width && height === spec.height) return null;
    return await makeSpecCrop(
      buffer,
      shot.aspect_ratio,
      `main-${shot.key}-${shot.aspect_ratio.replace(":", "x")}.jpg`,
    );
  } catch {
    return null;
  }
}

export async function cropMainImageShot(
  userId: number,
  productId: number,
  input: { run_id: number; shot_key: string; ratios?: unknown },
): Promise<MainImageSuite> {
  const suite = await getMainImageSuite(userId, productId, input.run_id);
  if (!suite) throw httpError("主图方案不存在", 404);
  const shot = findShot(suite, input.shot_key);
  if (!shot.asset_url) throw httpError("请先生成该镜头图片");

  const buffer = await loadMediaBuffer(shot.asset_url);
  const ratios = normalizeRatios(input.ratios);
  const crops: MainImageCrop[] = [];
  for (const ratio of ratios) {
    crops.push(await makeSpecCrop(buffer, ratio, `main-${shot.key}-${ratio.replace(":", "x")}.jpg`));
  }

  return mutateSuite(userId, productId, suite.run_id, (current) => {
    const target = findShot(current, shot.key);
    for (const crop of crops) {
      const index = target.crops.findIndex((item) => item.ratio === crop.ratio);
      if (index >= 0) target.crops[index] = crop;
      else target.crops.push(crop);
    }
    if (crops.some((crop) => crop.ratio === target.aspect_ratio)) target.qa = null;
    target.status = "cropped";
  });
}

export async function setMainImageShotQa(
  userId: number,
  productId: number,
  runId: number,
  shotKey: string,
  qa: ImageQaReport | null,
): Promise<MainImageSuite> {
  return mutateSuite(userId, productId, runId, (current) => {
    findShot(current, shotKey).qa = qa;
  });
}

export async function latestMainImageSuite(
  userId: number,
  productId: number,
): Promise<MainImageSuite | null> {
  const suite = await getMainImageSuite(userId, productId);
  if (!suite) return null;
  if (!suite.shots.some((shot) => shot.status === "generating")) return suite;
  try {
    return await refreshMainImageSuite(userId, productId, suite.run_id);
  } catch {
    return suite;
  }
}
