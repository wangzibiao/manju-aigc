import { and, eq } from "drizzle-orm";

import { DEFAULT_IMAGE_ASPECT_RATIO } from "@/lib/aspect-ratios";
import { renderManifestPrompt } from "@/lib/capability-manifest";
import { analyzeImageWithVision, generateReverseCopy, optionalScene } from "@/server/ai";
import { createGeneration, legacyScenarioOperationEnabled, toGenerationRecord } from "@/server/creations";
import { db } from "@/server/db";
import type { BillingDynamicRules } from "@/server/billing-dynamic";
import type { CostUsage } from "@/server/cost-pricing";
import type { MethodPricing } from "@/server/method-pricing";
import { aiTasks, runSteps } from "@/server/db/schema";
import { getComposeManifest } from "@/server/registry/manifests";
import { assertCapabilityEnabled } from "@/server/registry/store";
import { driveRun } from "@/server/runs/drive";
import { LEGACY_COMPOSE_IMAGE_SCENARIO_SLUG } from "@/server/scenarios/legacy-compose-image";
import { createScenarioRun } from "@/server/scenarios/run";
import { getActiveScenarioBySlug } from "@/server/scenarios/store";

export type ComposeMode = "image_swap" | "item_replace" | "ecom_gallery";

const POSE_LABELS: Record<string, string> = {
  keep: "保持原图姿势",
  standing: "自然站姿，重心均匀",
  fashion: "时尚全身站姿，肩线打开",
  side: "侧身 45 度站姿",
  walking: "行走中的抓拍姿态",
  sitting: "优雅坐姿",
};

const ANGLE_LABELS: Record<string, string> = {
  keep: "保持原图角度",
  front: "正面机位",
  side: "侧面 45 度机位",
  back: "背面机位",
  top: "轻微俯拍",
  low: "轻微仰拍",
};

const GALLERY_PLATFORMS: Record<string, { label: string; visual: string; copy: string }> = {
  douyin: {
    label: "抖音图文",
    visual: "竖版构图，商品主体大而清晰，背景干净、色彩对比强，顶部预留标题区，适合信息流快速抓眼",
    copy: "口语化、强钩子，前两行必须抓人，多用短句与前后对比，结尾引导互动或下单",
  },
  kuaishou: {
    label: "快手好物",
    visual: "真实生活实拍风，商品居中清晰，置于居家或使用场景，光线自然，突出性价比",
    copy: "接地气，像老铁分享，强调实测、耐用与价格优势，语气实在",
  },
  taobao: {
    label: "淘宝逛逛",
    visual: "商品细节与使用场景结合，画面清爽、质感细腻，适合选购参考",
    copy: "偏选购攻略，讲清材质、款式、适用人群与搭配，弱促销、强体验",
  },
  shipinhao: {
    label: "视频号图文",
    visual: "稳重可信的实拍图，构图规整，光线柔和，画面简洁有质感",
    copy: "稳重可信，讲清卖点与使用场景，语气克制，避免夸张表达",
  },
  xiaohongshu: {
    label: "小红书种草",
    visual: "生活化场景、自然光、低饱和或奶油色调，氛围感强，像真实用户随手拍",
    copy: "第一人称真实体验，场景化描述，适度使用 emoji，结尾给建议与话题标签",
  },
  moments: {
    label: "朋友圈带货",
    visual: "亲切日常风，主体清晰，背景干净，像朋友随手分享的真实照片",
    copy: "短、亲切、像朋友推荐，1-3 段即可，带个人使用感受与行动提示",
  },
};

const MAX_REFERENCES = 5;

function uniqueUrls(urls: (string | undefined)[]): string[] {
  return Array.from(
    new Set(urls.filter((url): url is string => Boolean(url && /^https?:\/\//i.test(url)))),
  ).slice(0, MAX_REFERENCES);
}

/** 视觉识别失败不阻断生图流程，只降级为无描述提示词。 */
async function safeAnalyze(
  url: string | undefined,
  userId: number,
  stepKey = "compose",
): Promise<string> {
  if (!url || !/^https?:\/\//i.test(url)) return "";
  try {
    const result = await optionalScene(
      "vision_analyze",
      (config, report) => analyzeImageWithVision(config, url, report),
      { userId, capability: "vision.analyze", stepKey },
    );
    if (!result) return "";
    if (result.data) {
      return Object.entries(result.data)
        .map(([key, value]) => {
          const text = typeof value === "string" ? value.trim() : "";
          return text ? `${key}：${text.slice(0, 160)}` : "";
        })
        .filter(Boolean)
        .join("；")
        .slice(0, 800);
    }
    return result.raw.trim().slice(0, 800);
  } catch {
    return "";
  }
}

function composePrompt(input: {
  mode: ComposeMode;
  style?: string;
  pose?: string;
  angle?: string;
  prompt?: string;
  itemSummary: string;
  referenceSummary: string;
  gallerySummaries: string;
}): string {  const parts: string[] = [];

  const manifestPrompt = getComposeManifest(input.mode)?.prompt ?? "";

  if (input.mode === "image_swap") {
    parts.push(manifestPrompt);
    const pose = POSE_LABELS[input.pose ?? "keep"];
    const angle = ANGLE_LABELS[input.angle ?? "keep"];
    if (pose) parts.push(`人物姿势：${pose}。`);
    if (angle) parts.push(`拍摄角度：${angle}。`);
  } else if (input.mode === "item_replace") {
    parts.push(manifestPrompt);
  } else {
    const platform = GALLERY_PLATFORMS[input.style ?? "douyin"] ?? GALLERY_PLATFORMS.douyin;
    parts.push(
      renderManifestPrompt(manifestPrompt, {
        platform_label: platform.label,
        platform_visual: platform.visual,
      }),
    );
  }

  if (input.itemSummary) parts.push(`物品图识别结果：${input.itemSummary}。`);
  if (input.referenceSummary) parts.push(`参考图识别结果：${input.referenceSummary}。`);
  if (input.gallerySummaries) parts.push(`商品图识别结果：${input.gallerySummaries}。`);

  const instruction = (input.prompt ?? "").trim().slice(0, 1_000);
  if (instruction) parts.push(`需求描述：${instruction}`);

  return parts.join("\n");
}

/** 场景化创建：Prompt 与参考图仍在本地组装，生图由场景的异步步骤完成。 */
async function composeViaScenario(
  userId: number,
  input: {
    mode: ComposeMode;
    prompt: string;
    referenceUrls: string[];
    aspectRatio: string;
    resolution: string;
    provider: string;
  },
) {
  const active = await getActiveScenarioBySlug(LEGACY_COMPOSE_IMAGE_SCENARIO_SLUG);
  if (!active) return null;

  const created = await createScenarioRun({
    userId,
    scenarioSlug: active.scenario.slug,
    inputs: {
      prompt: input.prompt,
      referenceUrlsJson: JSON.stringify(input.referenceUrls),
      aspectRatio: input.aspectRatio,
      resolution: input.resolution,
      scene: input.mode,
      provider: input.provider,
    },
  });
  const summary = await driveRun(userId, created.run.id);
  if (summary.status === "failed") {
    throw Object.assign(new Error(summary.error || "创建图片任务失败"), { status: 400 });
  }

  const [step] = await db
    .select()
    .from(runSteps)
    .where(and(eq(runSteps.runId, created.run.id), eq(runSteps.stepKey, "generate")))
    .limit(1);
  if (step?.status === "failed") {
    throw Object.assign(new Error(step.error || "创建图片任务失败"), { status: 400 });
  }
  if (!step?.aiTaskId) {
    throw Object.assign(new Error("创建图片任务失败"), { status: 400 });
  }

  const [task] = await db.select().from(aiTasks).where(eq(aiTasks.id, step.aiTaskId)).limit(1);
  if (!task) throw Object.assign(new Error("创建图片任务失败"), { status: 400 });
  return toGenerationRecord(task, "image");
}

export async function composeImageGeneration(
  userId: number,
  input: {
    mode: ComposeMode;
    prompt?: string;
    itemUrl?: string;
    referenceUrl?: string;
    imageUrls?: string[];
    aspectRatio?: string;
    resolution?: string;
    provider?: string;
    pose?: string;
    angle?: string;
    style?: string;
    billing?: {
      points: number;
      scene: string;
      remark?: string;
      dynamicRules?: BillingDynamicRules;
      pricing?: MethodPricing;
      usage?: CostUsage;
    };
  },
) {  const mode = input.mode;
  await assertCapabilityEnabled("compose_mode", mode);
  const galleryUrls = uniqueUrls(input.imageUrls ?? []);
  const referenceUrl = input.referenceUrl;
  const itemUrl = input.itemUrl;

  const referenceUrls =
    mode === "ecom_gallery"
      ? galleryUrls
      : uniqueUrls([referenceUrl, itemUrl]);

  if (!referenceUrls.length) {
    throw Object.assign(new Error("请先上传参考图"), { status: 400 });
  }

  const [itemSummary, referenceSummary, gallerySummaries] = await Promise.all([
    mode === "ecom_gallery" ? Promise.resolve("") : safeAnalyze(itemUrl, userId),
    mode === "ecom_gallery" ? Promise.resolve("") : safeAnalyze(referenceUrl, userId),
    mode === "ecom_gallery"
      ? Promise.all(galleryUrls.slice(0, 2).map((url) => safeAnalyze(url, userId))).then((list) =>
          list.filter(Boolean).join("；"),
        )
      : Promise.resolve(""),
  ]);

  const prompt = composePrompt({
    mode,
    style: input.style,
    pose: input.pose,
    angle: input.angle,
    prompt: input.prompt,
    itemSummary,
    referenceSummary,
    gallerySummaries,
  });

  if (legacyScenarioOperationEnabled("compose")) {
    const viaScenario = await composeViaScenario(userId, {
      mode,
      prompt,
      referenceUrls,
      aspectRatio: input.aspectRatio || DEFAULT_IMAGE_ASPECT_RATIO,
      resolution: input.resolution || "4k",
      provider: (input.provider ?? "").trim(),
    });
    if (viaScenario) return viaScenario;
  }

  return createGeneration(userId, {
    type: "image",
    prompt,
    provider: input.provider,
    referenceUrls,
    billing: input.billing,
    options: {
      aspect_ratio: input.aspectRatio || DEFAULT_IMAGE_ASPECT_RATIO,
      resolution: input.resolution || "4k",
      scene: mode,
    },
  });
}

const PRODUCT_ANALYSIS_GUIDE =
  "你是电商视觉与内容策划。先理解上传的商品图与用户需求，客观归纳商品信息，再把用户口语化的需求整理成清晰、可执行的带货需求描述：明确商品主体、卖点优先级、目标人群、使用场景、画面调性与需要保留的细节，并指出需要规避的错误（如编造品牌、价格、功效）。只基于图片和用户描述，不要虚构。";

const PRODUCT_ANALYSIS_SCHEMA =
  "只输出 JSON：summary（商品一句话概括）、features（从图片和描述中确认的卖点数组，3-5 条）、audience（目标人群）、scenes（使用场景数组）、description（优化后的需求描述，200-400 字，包含商品定位、核心卖点、目标人群、使用场景与画面风格要求，可直接用于生成带货图片和文案）。";

function textOf(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join("；");
  return "";
}

function listOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean);
  return textOf(value)
    .split(/[；\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export async function analyzeProductRequirement(
  userId: number,
  input: { text?: string; imageUrls?: string[] },
) {
  const text = (input.text ?? "").trim().slice(0, 2_000);
  const urls = uniqueUrls(input.imageUrls ?? []).slice(0, 3);
  if (!text && !urls.length) {
    throw Object.assign(new Error("请先上传商品图或填写需求描述"), { status: 400 });
  }

  const summaries = (
    await Promise.all(urls.map((url) => safeAnalyze(url, userId, "product_analysis")))
  ).filter(Boolean);
  const copy = await optionalScene(
    "copy_generate",
    (config, report) =>
      generateReverseCopy(
        config,
        {
          operationLabel: "产品需求分析",
          guide: PRODUCT_ANALYSIS_GUIDE,
          source: text ? `用户需求：${text}` : "用户未填写需求，请根据商品图推断",
          mediaType: urls.length ? "image" : "text",
          mediaSummary: summaries.join("；"),
          schema: PRODUCT_ANALYSIS_SCHEMA,
        },
        report,
      ),
    { userId, capability: "text.generate", stepKey: "product_analysis" },
  );

  if (!copy) {
    throw Object.assign(new Error("后台未启用文案生成接口，暂时无法分析产品"), { status: 400 });
  }

  const data = copy.data ?? {};
  const description = textOf(data.description ?? data.requirements ?? data["需求描述"]) || text;
  if (!description) {
    throw Object.assign(new Error("产品分析未返回有效描述，请补充需求后重试"), { status: 400 });
  }

  return {
    description,
    summary: textOf(data.summary),
    features: listOf(data.features ?? data.selling_points),
    audience: textOf(data.audience),
    scenes: listOf(data.scenes),
    image_analysis: summaries.join("；"),
  };
}
