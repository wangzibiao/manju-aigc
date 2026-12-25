import { and, desc, eq, sql } from "drizzle-orm";

import type { MediaIngestResult } from "@/lib/media-ingest";
import { vendorLabelForProvider } from "@/lib/provider-labels";
import {
  AiError,
  analyzeImageWithVision,
  generateReverseCopy,
  optionalScene,
  parseJsonLoose,
  parseShareLink,
  transcribeAudioDetailed,
} from "@/server/ai";
import type { ParsedLink } from "@/server/ai";
import {
  attachLegacyStep,
  beginLegacyRun,
  completeLegacyRun,
  linkLegacyRecord,
  type LegacyRunHandle,
  type LegacyRunLink,
} from "@/server/compat/legacy-run";
import { db } from "@/server/db";
import { prechargeBillingPoints, type BillingDynamicRules } from "@/server/billing-dynamic";
import type { CostUsage } from "@/server/cost-pricing";
import { prechargeMethodPoints, type MethodPricing } from "@/server/method-pricing";
import { aiTasks, reverseTasks } from "@/server/db/schema";
import { findImageConfig } from "@/server/image";
import { getOperationManifest } from "@/server/registry/manifests";
import { assertCapabilityEnabled } from "@/server/registry/store";
import { driveRun } from "@/server/runs/drive";
import { LEGACY_AUDIO_EXTRACT_SCENARIO_SLUG } from "@/server/scenarios/legacy-audio-extract";
import { LEGACY_COPY_REVERSE_SCENARIO_SLUG } from "@/server/scenarios/legacy-copy-reverse";
import { LEGACY_IMAGE_PROMPT_SCENARIO_SLUG } from "@/server/scenarios/legacy-image-prompt";
import { LEGACY_SEEDING_ARTICLE_SCENARIO_SLUG } from "@/server/scenarios/legacy-seeding-article";
import { LEGACY_VIDEO_PROMPT_SCENARIO_SLUG } from "@/server/scenarios/legacy-video-prompt";
import { createScenarioRun } from "@/server/scenarios/run";
import { getActiveScenarioBySlug } from "@/server/scenarios/store";
import { enqueueTask, pollTaskNow, submitTaskNow } from "@/server/tasks";
import { findVideoConfig } from "@/server/video";

const DEFAULT_REVERSE_GUIDE = "请根据来源内容输出结构化结果。";

function operationLabel(operation: string): string {
  return getOperationManifest(operation)?.name ?? operation;
}

function operationGuide(operation: string): string {
  return getOperationManifest(operation)?.prompt ?? DEFAULT_REVERSE_GUIDE;
}

const ARTICLE_TYPES: Record<string, { label: string; structure: string }> = {
  recommend: { label: "种草推荐", structure: "痛点切入 → 产品亮点 → 真实使用感受 → 推荐理由 → 适合人群。" },
  review: { label: "测评体验", structure: "测评背景 → 多维度实测（外观/性能/细节） → 优点与不足 → 客观结论。" },
  list: { label: "清单合集", structure: "按场景或价位列出 3-5 款，逐条讲亮点与适合人群，最后给出怎么选。" },
  scenario: { label: "场景解决方案", structure: "具体场景痛点 → 常见方案为何不够用 → 产品如何解决 → 使用步骤与实际效果。" },
  compare: { label: "对比推荐", structure: "选 2-3 个关键维度横向对比，讲清差异、取舍与最终选择逻辑。" },
  unboxing: { label: "开箱体验", structure: "包装与第一印象 → 上手细节 → 实际使用 → 惊喜点与不足。" },
  howto: { label: "使用教程", structure: "准备工作 → 分步骤操作说明 → 注意事项 → 进阶技巧。" },
  pitfalls: { label: "避坑指南", structure: "常见误区 → 踩坑经历 → 正确做法 → 选购与使用建议。" },
  new: { label: "新品上新", structure: "新品信息 → 升级点 → 与旧款差异 → 首发体验 → 适合谁。" },
  gift: { label: "送礼推荐", structure: "送礼场景与对象 → 为什么合适 → 包装与心意 → 价位建议。" },
  season: { label: "季节场景", structure: "换季痛点 → 场景化使用 → 搭配建议 → 囤货理由。" },
  repurchase: { label: "复购推荐", structure: "长期使用感受 → 为什么回购 → 消耗或替换周期 → 囤货建议。" },
  custom: { label: "自定义", structure: "按用户的类型说明自由组织，但保持真实体验感与清晰结构。" },
};

const ARTICLE_PLATFORMS: Record<string, { label: string; guide: string }> = {
  wechat: { label: "公众号推文", guide: "结构完整、有小标题分层，适合深度阅读，开头交代由来，结尾给出建议" },
  xiaohongshu: { label: "小红书长文", guide: "第一人称真实种草，强调使用场景与细节感受，适度 emoji，结尾带话题标签" },
  zhihu: { label: "知乎好物", guide: "理性推荐，讲清选择逻辑、参数差异与适用边界，避免夸张营销话术" },
  private: { label: "私域社群", guide: "熟客语气，像在群里认真推荐，可信、简短直接，给出明确行动建议" },
};

const ARTICLE_LENGTHS: Record<string, { label: string; range: string; note: string }> = {
  short: { label: "短文章", range: "500-700", note: "3-4 个段落，快速讲清一个核心卖点。" },
  standard: { label: "标准文章", range: "800-1000", note: "5-6 个小节，兼顾体验细节与卖点拆解。" },
  long: { label: "深度长文", range: "1000-1500", note: "7-9 个小节，补充对比、场景与长期使用感受。" },
};

const COMMERCE_PLATFORM_GUIDES: Record<string, string> = {
  抖音图文: "口语化、强钩子，前两行必须抓人，多用短句与前后对比，结尾引导互动或下单。",
  快手好物: "接地气，像老铁分享，强调实测、耐用与价格优势，语气实在。",
  淘宝逛逛: "偏选购攻略，讲清材质、款式、适用人群与搭配，弱促销、强体验。",
  视频号图文: "稳重可信，讲清卖点与使用场景，语气克制，避免夸张表达。",
  小红书种草: "第一人称真实体验，场景化描述，适度使用 emoji，结尾给建议与话题标签。",
  朋友圈带货: "短、亲切、像朋友推荐，1-3 段即可，带个人使用感受与行动提示。",
};

function seedingSettingsGuide(settings?: Record<string, string>): string {
  if (!settings) return "";
  const typeKey = settings.article_type ?? "recommend";
  const type = ARTICLE_TYPES[typeKey] ?? ARTICLE_TYPES.recommend;
  const customType = (settings.custom_type ?? "").trim().slice(0, 40);
  const typeLabel = typeKey === "custom" && customType ? customType : type.label;
  const platform =
    ARTICLE_PLATFORMS[settings.article_platform ?? "wechat"] ?? ARTICLE_PLATFORMS.wechat;
  const length = ARTICLE_LENGTHS[settings.article_length ?? "standard"] ?? ARTICLE_LENGTHS.standard;
  return [
    `文章类型：${typeLabel}。${type.structure}${typeKey === "custom" && customType ? `（用户自定义：${customType}）` : ""}`,
    `发布平台：${platform.label}，${platform.guide}。`,
    `目标篇幅：${length.label}，正文约 ${length.range} 字；${length.note}`,
    "标题、正文分段（每段带小标题）、卖点与话题标签都要匹配所选类型和平台。",
  ].join("\n");
}

function sourceLabel(input: { sourceUrl?: string; sourceFile?: string; platform?: string }): string {
  if (input.sourceUrl) return `${input.platform || "链接"}：${input.sourceUrl}`;
  if (input.sourceFile) return `上传文件：${input.sourceFile}`;
  return "未提供来源内容";
}

export function buildReverseResult(input: {
  operation: string;
  platform?: string;
  mediaType?: string;
  sourceUrl?: string;
  sourceFile?: string;
}) {
  const operation = input.operation || "script";
  const label = operationLabel(operation);
  const guide = operationGuide(operation);
  const source = sourceLabel(input);
  const media = input.mediaType || "video";

  if (operation === "image_prompt") {
    return {
      prompt: [
        `# ${label}（本地生成）`,
        "",
        `来源：${source}`,
        `素材类型：${media}`,
        "",
        "## 分析要点",
        guide,
        "",
        "## 交付模板",
        "1. 图片主题：一句话概括画面主题",
        "2. 主体与构图：主体、位置、景别与留白",
        "3. 风格与光线：风格、色调、光线方向与质感",
        "4. 相似图片提示词：中英文各至少一条",
        "",
        "> 当前为本地占位结果：未调用外部 AI 模型，接入模型后会自动替换为真实解析内容。",
      ].join("\n"),
      negativePrompt: DEFAULT_NEGATIVE,
      analysis: {
        任务类型: label,
        来源: source,
        素材类型: media,
        图片主题: "待接入模型后生成",
        主体: "待接入模型后生成",
        构图: "待接入模型后生成",
        风格光线: "待接入模型后生成",
        相似图片提示词: "待接入模型后生成",
        说明: "本地占位解析，未调用外部服务",
      },
    };
  }

  if (operation === "audio_extract") {
    return {
      prompt: [
        `# ${label}`,
        "",
        `来源：${source}`,
        "",
        "## 音频转写",
        "未获取到转写结果：请确认已上传音频文件（或可公网访问的音频链接），并在后台启用「音频转写」接口。",
        "",
        "> 当前为本地占位结果：未调用外部语音转写服务。",
      ].join("\n"),
      negativePrompt: "",
      analysis: {
        任务类型: label,
        来源: source,
        音频转写: "待接入语音转写接口后生成",
        说明: "本地占位解析，未调用外部服务",
      },
    };
  }

  if (operation === "video_prompt") {
    return {
      prompt: [
        `# ${label}（本地生成）`,
        "",
        `来源：${source}`,
        `素材类型：${media}`,
        "",
        "## 分析要点",
        guide,
        "",
        "## 交付模板",
        "1. 镜头语言：景别、运镜、机位与转场",
        "2. 节奏：剪辑速度、卡点与段落起伏",
        "3. 画风：色调、质感与视觉风格",
        "4. 分镜提示词：按镜头顺序输出可复用提示词",
        "",
        "> 当前为本地占位结果：未调用外部 AI 模型，接入模型后会自动替换为真实解析内容。",
      ].join("\n"),
      negativePrompt: DEFAULT_NEGATIVE,
      analysis: {
        任务类型: label,
        来源: source,
        素材类型: media,
        镜头语言: "待接入模型后生成",
        节奏: "待接入模型后生成",
        画风: "待接入模型后生成",
        分镜提示词: "待接入模型后生成",
        说明: "本地占位解析，未调用外部服务",
      },
    };
  }

  const prompt = [
    `# ${label}（本地生成）`,
    "",
    `来源：${source}`,
    `素材类型：${media}`,
    "",
    "## 分析要点",
    guide,
    "",
    "## 交付模板",
    "1. 核心主题：一句话概括内容主线",
    "2. 关键卖点：列出 3-5 个可复用卖点",
    "3. 分镜/画面：按顺序给出画面与口播",
    "4. 风格参数：构图、光线、色彩、镜头语言",
    "5. 风险与改进：需要规避的表达与优化方向",
    "",
    "> 当前为本地占位结果：未调用外部 AI 模型，接入模型后会自动替换为真实解析内容。",
  ].join("\n");

  return {
    prompt,
    negativePrompt: "低清晰度，模糊，畸形，水印，文字乱码，过度锐化",
    analysis: {
      任务类型: label,
      来源: source,
      素材类型: media,
      核心主题: "待接入模型后生成",
      关键卖点: "待接入模型后生成",
      风格建议: "写实、干净、商业短视频质感",
      说明: "本地占位解析，未调用外部服务",
    },
  };
}

export function audioExtractResult(input: {
  label: string;
  source: string;
  transcript: string;
  author?: string;
  duration?: number;
}) {
  const text = input.transcript
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
  const analysis: Record<string, unknown> = {
    任务类型: input.label,
    来源: input.source,
    字数: text.replace(/\s/g, "").length,
  };
  if (input.author) analysis.作者 = input.author;
  if (input.duration) analysis.时长 = `${Math.round(input.duration)} 秒`;
  return { prompt: text, negativePrompt: "", analysis };
}

const IMAGE_PROMPT_SCHEMA =
  "只输出 JSON：theme（图片主题）、subject（画面主体）、composition（构图）、style（画面风格）、lighting（光线）、similar_prompts（相似图片提示词数组，3 条，中英文各至少一条，可直接复用到图片模型）。不要输出分镜、镜头脚本或视频相关内容。";

const VIDEO_PROMPT_SCHEMA =
  "只输出 JSON：camera（镜头语言）、rhythm（节奏）、style（画风）、storyboard_prompts（视频转分镜提示词数组，按镜头顺序拆分，每项包含画面内容与运镜方式，可直接复用到视频模型）。不要输出卖点、口播稿或电商话术。";

const SEEDING_SCHEMA =
  "只输出 JSON：title（标题）、summary（一句话摘要）、sections（正文段落数组，每项包含 heading 小标题与 content 正文）、selling_points（卖点数组）、hashtags（话题标签数组）、style（配图风格）、prompt（配图提示词）、negative_prompt（负向提示词）。文章要像真实用户分享，避免夸大宣传。";

function operationSchema(operation: string): string | undefined {
  if (operation === "image_prompt") return IMAGE_PROMPT_SCHEMA;
  if (operation === "video_prompt") return VIDEO_PROMPT_SCHEMA;
  if (operation === "seeding_article") return SEEDING_SCHEMA;
  return undefined;
}

const AUDIO_PATTERN = /\.(mp3|wav|m4a|aac|flac|ogg|opus|amr|wma)(?:[?#]|$)/i;
const DEFAULT_NEGATIVE = "低清晰度，模糊，畸形，水印，文字乱码，过度锐化";

function isAudioSource(input: { mediaType?: string; sourceUrl?: string; sourceFile?: string }): boolean {
  if ((input.mediaType || "").toLowerCase() === "audio") return true;
  return AUDIO_PATTERN.test(input.sourceFile || input.sourceUrl || "");
}

function inlineText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map((item) => inlineText(item)).filter(Boolean).join("\n");
  }
  return JSON.stringify(value, null, 2);
}

function mediaSummary(media: ParsedLink): string {
  return [
    media.title ? `标题：${media.title}` : "",
    media.author ? `作者：${media.author}` : "",
    media.desc ? `描述：${media.desc.slice(0, 500)}` : "",
    media.duration ? `时长：${Math.round(media.duration)} 秒` : "",
    media.quality ? `清晰度：${media.quality}` : "",
  ]
    .filter(Boolean)
    .join("；");
}

function pick(data: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = inlineText(data[key]);
    if (value.trim()) return value.trim();
  }
  return "";
}

function listPrompt(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (!Array.isArray(value)) return inlineText(value).trim();
  return value
    .map((item, index) => {
      const text = inlineText(item).trim();
      return text ? `${index + 1}. ${text}` : "";
    })
    .filter(Boolean)
    .join("\n");
}

function compactAnalysis(entries: Record<string, string>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(entries).filter(([, value]) => value.trim() !== ""));
}

function sectionText(value: unknown): string {
  if (!Array.isArray(value)) return inlineText(value).trim();
  return value
    .map((item, index) => {
      if (typeof item === "string") return `${index + 1}. ${item}`;
      const record = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
      const heading = inlineText(record.heading ?? record.title ?? record["小标题"]).trim();
      const content = inlineText(
        record.content ?? record.text ?? record["正文"] ?? record["口播"],
      ).trim();
      if (heading || content) return [heading ? `### ${heading}` : "", content].filter(Boolean).join("\n");
      return `${index + 1}. ${inlineText(item)}`;
    })
    .filter(Boolean)
    .join("\n\n");
}

function tagText(value: unknown): string {
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        const text = inlineText(item).trim();
        if (!text) return "";
        return text.startsWith("#") ? text : `#${text}`;
      })
      .filter(Boolean)
      .join(" ");
  }
  return inlineText(value).trim();
}

function copyResult(data: Record<string, unknown> | null, raw: string, operation: string) {
  const text = raw.trim();
  if (!data) {
    return {
      prompt: text,
      negativePrompt: DEFAULT_NEGATIVE,
      analysis: { 生成结果: text } as Record<string, unknown>,
    };
  }

  if (operation === "image_prompt") {
    const theme = pick(data, "theme", "主题", "图片主题");
    const subject = pick(data, "subject", "主体", "画面主体");
    const composition = pick(data, "composition", "构图");
    const style = pick(data, "style", "风格", "画面风格");
    const lighting = pick(data, "lighting", "光线");
    const styleLight =
      [style, lighting].filter(Boolean).join("；") || pick(data, "style_light", "风格光线");
    const similar = listPrompt(
      data.similar_prompts ?? data["相似图片提示词"] ?? data.prompts ?? data.prompt,
    );
    return {
      prompt: [theme ? `# ${theme}` : "", similar].filter(Boolean).join("\n\n") || text,
      negativePrompt: inlineText(data.negative_prompt) || DEFAULT_NEGATIVE,
      analysis: compactAnalysis({
        图片主题: theme,
        主体: subject,
        构图: composition,
        风格光线: styleLight,
        相似图片提示词: similar,
      }),
    };
  }

  if (operation === "video_prompt") {
    const camera = pick(data, "camera", "镜头语言");
    const rhythm = pick(data, "rhythm", "节奏");
    const style = pick(data, "style", "画风", "风格");
    const shots = listPrompt(
      data.storyboard_prompts ?? data["分镜提示词"] ?? data.shots ?? data.prompt,
    );
    const prompt = [
      camera ? `## 镜头语言\n${camera}` : "",
      rhythm ? `## 节奏\n${rhythm}` : "",
      style ? `## 画风\n${style}` : "",
      shots ? `## 分镜提示词\n${shots}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    return {
      prompt: prompt || text,
      negativePrompt: inlineText(data.negative_prompt) || DEFAULT_NEGATIVE,
      analysis: compactAnalysis({
        镜头语言: camera,
        节奏: rhythm,
        画风: style,
        分镜提示词: shots,
      }),
    };
  }

  const prompt = [
    data.title ? `# ${inlineText(data.title)}` : "",
    data.summary ? `## 概述\n${inlineText(data.summary)}` : "",
    data.selling_points ? `## 卖点\n${inlineText(data.selling_points)}` : "",
    data.sections ? `## 正文\n${sectionText(data.sections)}` : "",
    data.camera ? `## 镜头\n${inlineText(data.camera)}` : "",
    data.style ? `## 风格\n${inlineText(data.style)}` : "",
    data.hashtags ? `## 话题标签\n${tagText(data.hashtags)}` : "",
    data.prompt ? `## 生成提示词\n${inlineText(data.prompt)}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const analysis = {
    核心主题: [inlineText(data.title), inlineText(data.summary)].filter(Boolean).join(" - "),
    关键卖点: inlineText(data.selling_points),
    正文: sectionText(data.sections),
    镜头语言: inlineText(data.camera),
    风格建议: inlineText(data.style),
    话题标签: tagText(data.hashtags),
    风险提示: inlineText(data.risks),
    生成提示词: inlineText(data.prompt),
  };

  return {
    prompt: prompt || text,
    negativePrompt: inlineText(data.negative_prompt) || DEFAULT_NEGATIVE,
    analysis: Object.fromEntries(
      Object.entries(analysis).filter(([, value]) => value.trim() !== ""),
    ) as Record<string, unknown>,
  };
}

async function insertReverseTask(
  userId: number,
  input: {
    operation: string;
    platform?: string;
    mediaType?: string;
    sourceType?: string;
    sourceUrl?: string;
    sourceFile?: string;
    mediaIngest?: MediaIngestResult | null;
  },
  result: { prompt: string; negativePrompt: string; analysis: Record<string, unknown> },
  status = "success",
  errorMessage = "",
  link: LegacyRunLink | null = null,
) {
  const analysis = input.mediaIngest
    ? { ...result.analysis, media_ingest: input.mediaIngest }
    : result.analysis;
  const [row] = await db
    .insert(reverseTasks)
    .values({
      userId,
      platform: (input.platform ?? "").slice(0, 32),
      mediaType: (input.mediaType ?? "video").slice(0, 16),
      sourceType: (input.sourceType ?? "url").slice(0, 16),
      sourceUrl: input.sourceUrl ?? "",
      sourceFile: input.sourceFile ?? "",
      operation: (input.operation ?? "").slice(0, 64),
      prompt: result.prompt,
      negativePrompt: result.negativePrompt,
      analysis,
      status,
      errorMessage,
    })
    .returning();

  if (!row) throw new Error("创建解析任务失败");

  if (link) {
    await linkLegacyRecord({
      userId,
      runId: link.runId,
      legacyKind: "reverse_task",
      legacyId: row.id,
    });
    if (link.owned && link.stepId) {
      const succeeded = status === "success";
      await completeLegacyRun({
        userId,
        runId: link.runId,
        stepId: link.stepId,
        status: succeeded ? "succeeded" : "failed",
        output: succeeded
          ? { task_id: row.id, operation: row.operation, platform: row.platform }
          : {},
        error: succeeded ? "" : errorMessage || "解析失败",
      });
    }
  }

  return {
    task_id: row.id,
    platform: row.platform,
    media_type: row.mediaType,
    operation: row.operation,
    status: row.status,
    pending: false,
    prompt: row.prompt,
    negative_prompt: row.negativePrompt,
    analysis: row.analysis,
    error_message: row.errorMessage || undefined,
  };
}

/** 旧 operation 按名称灰度到场景执行；未列出的 operation 继续走本地实现。 */
export function legacyScenarioOperationEnabled(operation: string): boolean {
  const raw = (process.env.SCENARIO_LEGACY_OPERATIONS ?? "").trim().toLowerCase();
  if (!raw) return false;
  const list = raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return list.includes("all") || list.includes(operation.toLowerCase());
}

/** 与旧链路一致：对象结果按“字段：值”拼接，非对象只保留前 1200 字。 */
function flattenVisionOutput(output: unknown): string {
  const raw = typeof output === "string" ? output : inlineText(output);
  if (!raw.trim()) return "";
  const parsed = parseJsonLoose(raw);
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    return Object.entries(parsed as Record<string, unknown>)
      .map(([key, value]) => {
        const text = inlineText(value).trim();
        return text ? `${key}：${text.slice(0, 200)}` : "";
      })
      .filter(Boolean)
      .join("；");
  }
  return raw.trim().slice(0, 1_200);
}

/**
 * image_prompt 的场景化执行：与旧链路共用 copyResult 映射与 reverse_tasks 落库，
 * 因此响应结构保持一致；场景或图片地址不满足时返回 null，回退旧实现。
 */
async function reverseViaScenario(
  userId: number,
  input: {
    operation: string;
    platform?: string;
    mediaType?: string;
    sourceType?: string;
    sourceUrl?: string;
    sourceFile?: string;
    userContent?: string;
    settings?: Record<string, string>;
  },
) {
  const sourceUrl = input.sourceUrl ?? "";
  if (!/^https?:\/\//i.test(sourceUrl)) return null;
  const active = await getActiveScenarioBySlug(LEGACY_IMAGE_PROMPT_SCENARIO_SLUG);
  if (!active) return null;

  const created = await createScenarioRun({
    userId,
    scenarioSlug: active.scenario.slug,
    inputs: {
      imageUrl: sourceUrl,
      source: sourceLabel(input),
      userContent: (input.userContent ?? "").trim().slice(0, 2_000),
    },
  });
  const summary = await driveRun(userId, created.run.id);
  const scenarioLink: LegacyRunLink = { runId: created.run.id, stepId: null, owned: false };
  if (summary.status !== "succeeded") {
    const message = summary.error || "解析失败";
    await insertReverseTask(
      userId,
      input,
      { prompt: "", negativePrompt: "", analysis: { 错误: message } },
      "failed",
      message,
      scenarioLink,
    );
    throw new Error(message);
  }

  const data =
    summary.output && typeof summary.output === "object" && !Array.isArray(summary.output)
      ? (summary.output as Record<string, unknown>)
      : null;
  const mapped = copyResult(data, "", input.operation);
  const analysis: Record<string, unknown> = { ...mapped.analysis };
  const visionStep = summary.steps.find(
    (step) => step.stepKey === "vision" && step.status === "succeeded",
  );
  const visionSummary = flattenVisionOutput(visionStep?.output);
  if (visionSummary) analysis.图片解析 = visionSummary.slice(0, 2_000);

  return insertReverseTask(
    userId,
    input,
    {
      prompt: mapped.prompt,
      negativePrompt: mapped.negativePrompt,
      analysis,
    },
    "success",
    "",
    scenarioLink,
  );
}

/**
 * audio_extract 的场景化执行：转写由内置处理器完成。
 * ASR 未启用时处理器返回空转写，沿用旧实现的占位结果；失败仍写失败记录并抛出。
 */
async function reverseAudioViaScenario(
  userId: number,
  input: {
    operation: string;
    platform?: string;
    mediaType?: string;
    sourceType?: string;
    sourceUrl?: string;
    sourceFile?: string;
    userContent?: string;
  },
) {
  const sourceUrl = input.sourceUrl ?? "";
  if (!/^https?:\/\//i.test(sourceUrl)) return null;
  const active = await getActiveScenarioBySlug(LEGACY_AUDIO_EXTRACT_SCENARIO_SLUG);
  if (!active) return null;

  const created = await createScenarioRun({
    userId,
    scenarioSlug: active.scenario.slug,
    inputs: { sourceUrl },
  });
  const summary = await driveRun(userId, created.run.id);
  const scenarioLink: LegacyRunLink = { runId: created.run.id, stepId: null, owned: false };
  if (summary.status !== "succeeded") {
    const message = summary.error || "解析失败";
    await insertReverseTask(
      userId,
      input,
      { prompt: "", negativePrompt: "", analysis: { 错误: message } },
      "failed",
      message,
      scenarioLink,
    );
    throw new Error(message);
  }

  const transcribeStep = summary.steps.find(
    (step) => step.stepKey === "transcribe" && step.status === "succeeded",
  );
  const output =
    transcribeStep?.output && typeof transcribeStep.output === "object"
      ? (transcribeStep.output as Record<string, unknown>)
      : {};
  const transcript = typeof output.transcript === "string" ? output.transcript.trim() : "";

  const label = operationLabel(input.operation);
  const source = sourceLabel(input);
  if (transcript) {
    return insertReverseTask(
      userId,
      input,
      audioExtractResult({ label, source, transcript }),
      "success",
      "",
      scenarioLink,
    );
  }

  const fallback = buildReverseResult(input);
  const userContent = (input.userContent ?? "").trim().slice(0, 2_000);
  const summaryText = [
    input.platform ? `发布平台：${input.platform}` : "",
    userContent ? `用户补充信息：${userContent}` : "",
  ]
    .filter(Boolean)
    .join("；");
  const analysis: Record<string, unknown> = { ...fallback.analysis };
  if (summaryText) analysis.素材解析 = summaryText;
  return insertReverseTask(
    userId,
    input,
    {
      prompt: fallback.prompt,
      negativePrompt: fallback.negativePrompt,
      analysis,
    },
    "success",
    "",
    scenarioLink,
  );
}

/** 需要迁移到单步 copy 场景的 operation。 */const LEGACY_COPY_SCENARIOS: Record<string, string> = {
  seeding_article: LEGACY_SEEDING_ARTICLE_SCENARIO_SLUG,
  video_script_reverse: LEGACY_COPY_REVERSE_SCENARIO_SLUG,
  talking_video_reverse: LEGACY_COPY_REVERSE_SCENARIO_SLUG,
  dance_action_reverse: LEGACY_COPY_REVERSE_SCENARIO_SLUG,
  drama_script_reverse: LEGACY_COPY_REVERSE_SCENARIO_SLUG,
  commerce_video_reverse: LEGACY_COPY_REVERSE_SCENARIO_SLUG,
  commerce_script: LEGACY_COPY_REVERSE_SCENARIO_SLUG,
  rewrite: LEGACY_COPY_REVERSE_SCENARIO_SLUG,
  video_prompt: LEGACY_VIDEO_PROMPT_SCENARIO_SLUG,
};

type ReverseCopyContext = {
  label: string;
  guide: string;
  source: string;
  mediaType: string;
  summary: string;
  transcript: string;
  visionSummary: string;
  media: ParsedLink | null;
};

/**
 * 单步 copy 类 operation 的场景执行：素材解析仍由旧入口完成，
 * 场景接管模型调用与 Schema；响应继续走 copyResult 映射并落 reverse_tasks。
 */
async function reverseCopyViaScenario(
  userId: number,
  input: {
    operation: string;
    platform?: string;
    mediaType?: string;
    sourceType?: string;
    sourceUrl?: string;
    sourceFile?: string;
    userContent?: string;
    settings?: Record<string, string>;
  },
  context: ReverseCopyContext,
) {
  const scenarioSlug = LEGACY_COPY_SCENARIOS[input.operation];
  if (!scenarioSlug) return null;
  const active = await getActiveScenarioBySlug(scenarioSlug);
  if (!active) return null;

  const mediaSummary = [
    context.summary,
    context.transcript ? `音频转写全文：\n${context.transcript.slice(0, 12_000)}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const created = await createScenarioRun({
    userId,
    scenarioSlug: active.scenario.slug,
    inputs: {
      label: context.label,
      guide: context.guide,
      source: context.source,
      mediaType: context.mediaType,
      mediaSummary: mediaSummary || "未提供额外素材解析",
    },
  });
  const summary = await driveRun(userId, created.run.id);
  const scenarioLink: LegacyRunLink = { runId: created.run.id, stepId: null, owned: false };
  if (summary.status !== "succeeded") {
    const message = summary.error || "解析失败";
    await insertReverseTask(
      userId,
      input,
      { prompt: "", negativePrompt: "", analysis: { 错误: message } },
      "failed",
      message,
      scenarioLink,
    );
    throw new Error(message);
  }

  const data =
    summary.output && typeof summary.output === "object" && !Array.isArray(summary.output)
      ? (summary.output as Record<string, unknown>)
      : null;
  const mapped = copyResult(data, "", input.operation);
  const analysis: Record<string, unknown> = { ...mapped.analysis };
  if (context.media?.author) analysis.作者 = context.media.author;
  if (context.media?.duration) analysis.时长 = `${Math.round(context.media.duration)} 秒`;
  if (context.transcript) analysis.音频转写 = context.transcript.slice(0, 2_000);
  if (context.visionSummary) analysis.图片解析 = context.visionSummary.slice(0, 2_000);

  return insertReverseTask(
    userId,
    input,
    {
      prompt: mapped.prompt,
      negativePrompt: mapped.negativePrompt,
      analysis,
    },
    "success",
    "",
    scenarioLink,
  );
}

export async function createReverseTask(
  userId: number,
  input: {
    operation: string;
    platform?: string;
    mediaType?: string;
    sourceType?: string;
    sourceUrl?: string;
    sourceFile?: string;
    extractAudio?: boolean;
    userContent?: string;
    settings?: Record<string, string>;
    mediaIngest?: MediaIngestResult | null;
  },
) {
  const operation = input.operation || "script";
  await assertCapabilityEnabled("operation", operation);
  const label = operationLabel(operation);
  let guide = operationGuide(operation);
  if (operation === "seeding_article") {
    guide = [guide, seedingSettingsGuide(input.settings)].filter(Boolean).join("\n");
  }
  const commerceGuide = input.platform ? COMMERCE_PLATFORM_GUIDES[input.platform] : "";
  if (operation === "commerce_script" && commerceGuide) {
    guide = `${guide}\n发布平台：${input.platform}。${commerceGuide}`;
  }
  const source = sourceLabel(input);
  const mediaType = input.mediaType || "video";
  const scenarioPreferred = legacyScenarioOperationEnabled(operation);

  // 场景迁移开启时由场景 Run 承载链路；否则补建兼容 Run，让旧记录可反查。
  const compat: LegacyRunHandle | null = scenarioPreferred
    ? null
    : await beginLegacyRun({
        userId,
        legacyKind: "reverse_task",
        recipeKey: `reverse:${operation}`,
        inputs: {
          operation,
          platform: input.platform ?? "",
          media_type: mediaType,
          source_type: input.sourceType ?? "url",
          source_url: (input.sourceUrl ?? "").slice(0, 2_000),
          source_file: (input.sourceFile ?? "").slice(0, 2_000),
        },
        stepKey: "reverse",
        stepKind: "reverse",
        stepStatus: "running",
      });

  try {
    if (operation === "image_prompt" && legacyScenarioOperationEnabled(operation)) {
      const viaScenario = await reverseViaScenario(userId, input);
      if (viaScenario) return viaScenario;
    }
    if (operation === "audio_extract" && legacyScenarioOperationEnabled(operation)) {
      const viaScenario = await reverseAudioViaScenario(userId, input);
      if (viaScenario) return viaScenario;
    }

    let media: ParsedLink | null = null;
    if (
      input.sourceType === "url" &&
      !isAudioSource(input) &&
      /^https?:\/\//i.test(input.sourceUrl || "")
    ) {
      media = await optionalScene(
        "link_parse",
        async (config, report) => {
          const parsed = await parseShareLink(config, input.sourceUrl!);
          report({ units: 1, unitLabel: "call", seconds: parsed.duration || 0 });
          return parsed;
        },
        { userId, capability: "link.parse", runId: compat?.runId ?? null, stepKey: "reverse" },
      );
    }

    let transcript = "";
    if (isAudioSource(input) && /^https?:\/\//i.test(input.sourceUrl || "")) {
      transcript =
        (await optionalScene(
          "asr_transcribe",
          async (config, report) => {
            const result = await transcribeAudioDetailed(config, input.sourceUrl!);
            const seconds = (result.segments ?? []).reduce(
              (max, item) => Math.max(max, Number(item.end_sec) || 0),
              0,
            );
            report(
              seconds > 0
                ? { units: Math.round(seconds), unitLabel: "second", seconds }
                : { units: 1, unitLabel: "call" },
            );
            return result.text;
          },
          { userId, capability: "asr.transcribe", runId: compat?.runId ?? null, stepKey: "reverse" },
        )) ?? "";
    }

    // 图片素材先走视觉理解，反推与图文创作才能拿到真实画面信息。
    let visionSummary = "";
    const imageSource =
      (input.mediaType || "").toLowerCase() === "image" ||
      /\.(png|jpe?g|webp|gif|bmp|avif)(?:[?#]|$)/i.test(input.sourceUrl || input.sourceFile || "");
    if (operation !== "audio_extract" && imageSource && /^https?:\/\//i.test(input.sourceUrl || "")) {
      try {
        const vision = await optionalScene(
          "vision_analyze",
          (config, report) => analyzeImageWithVision(config, input.sourceUrl!, report),
          { userId, capability: "vision.analyze", runId: compat?.runId ?? null, stepKey: "reverse" },
        );
        if (vision) {
          visionSummary = vision.data
            ? Object.entries(vision.data)
                .map(([key, value]) => {
                  const text = inlineText(value).trim();
                  return text ? `${key}：${text.slice(0, 200)}` : "";
                })
                .filter(Boolean)
                .join("；")
            : vision.raw.trim().slice(0, 1_200);
        }
      } catch {
        visionSummary = "";
      }
    }

    if (operation === "audio_extract" && transcript.trim()) {
      return insertReverseTask(
        userId,
        input,
        audioExtractResult({
          label,
          source,
          transcript,
          author: media?.author,
          duration: media?.duration,
        }),
        "success",
        "",
        compat,
      );
    }

    const userContent = (input.userContent ?? "").trim().slice(0, 2_000);
    const summary = [
      input.platform ? `发布平台：${input.platform}` : "",
      media ? mediaSummary(media) : "",
      userContent ? `用户补充信息：${userContent}` : "",
      visionSummary ? `图片解析：${visionSummary}` : "",
    ]
      .filter(Boolean)
      .join("；");
    if (operation !== "audio_extract") {
      if (legacyScenarioOperationEnabled(operation)) {
        const viaScenario = await reverseCopyViaScenario(
          userId,
          input,
          { label, guide, source, mediaType, summary, transcript, visionSummary, media },
        );
        if (viaScenario) return viaScenario;
      }

      const copy = await optionalScene(
        "copy_generate",
        (config, report) =>
          generateReverseCopy(
            config,
            {
              operationLabel: label,
              guide,
              source,
              mediaType,
              mediaSummary: summary,
              transcript,
              schema: operationSchema(operation),
            },
            report,
          ),
        { userId, capability: "text.generate", runId: compat?.runId ?? null, stepKey: "reverse" },
      );

      if (copy) {
        const mapped = copyResult(copy.data, copy.raw, operation);
        const analysis: Record<string, unknown> = { ...mapped.analysis };
        if (media?.author) analysis.作者 = media.author;
        if (media?.duration) analysis.时长 = `${Math.round(media.duration)} 秒`;
        if (transcript) analysis.音频转写 = transcript.slice(0, 2_000);
        if (visionSummary) analysis.图片解析 = visionSummary.slice(0, 2_000);
        return insertReverseTask(userId, input, { ...mapped, analysis }, "success", "", compat);
      }
    }

    const fallback = buildReverseResult(input);
    const analysis: Record<string, unknown> = { ...fallback.analysis };
    if (summary) analysis.素材解析 = summary;
    if (transcript) analysis.音频转写 = transcript.slice(0, 2_000);
    return insertReverseTask(
      userId,
      input,
      {
        prompt: fallback.prompt,
        negativePrompt: fallback.negativePrompt,
        analysis,
      },
      "success",
      "",
      compat,
    );
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "解析失败";
    if (cause instanceof AiError) {
      await insertReverseTask(
        userId,
        input,
        { prompt: "", negativePrompt: "", analysis: { 错误: message } },
        "failed",
        message,
        compat,
      );
    } else if (compat) {
      await completeLegacyRun({
        userId,
        runId: compat.runId,
        stepId: compat.stepId,
        status: "failed",
        error: message,
      });
    }
    throw cause;
  }
}

export function toReverseTask(row: typeof reverseTasks.$inferSelect) {
  return {
    id: row.id,
    task_id: row.id,
    platform: row.platform,
    media_type: row.mediaType,
    source_type: row.sourceType,
    source_url: row.sourceUrl,
    source_file: row.sourceFile,
    operation: row.operation,
    prompt: row.prompt,
    negative_prompt: row.negativePrompt,
    analysis: row.analysis as Record<string, unknown>,
    status: row.status,
    error_message: row.errorMessage,
    create_time: Math.floor(row.createTime.getTime() / 1000),
    update_time: Math.floor(row.updateTime.getTime() / 1000),
  };
}

export async function listReverseTasks(
  userId: number,
  page: number,
  limit: number,
  operation = "",
) {
  const conditions = [eq(reverseTasks.userId, userId)];
  if (operation) conditions.push(eq(reverseTasks.operation, operation));
  const where = and(...conditions);
  const offset = (page - 1) * limit;

  const [rows, totals] = await Promise.all([
    db
      .select()
      .from(reverseTasks)
      .where(where)
      .orderBy(desc(reverseTasks.createTime), desc(reverseTasks.id))
      .limit(limit)
      .offset(offset),
    db.select({ value: sql<number>`count(*)::int` }).from(reverseTasks).where(where),
  ]);

  const total = Number(totals[0]?.value ?? 0);
  return {
    list: rows.map(toReverseTask),
    total,
    page,
    limit,
    total_pages: Math.max(1, Math.ceil(total / limit)),
  };
}

export async function getReverseTask(userId: number, id: number) {
  const rows = await db
    .select()
    .from(reverseTasks)
    .where(and(eq(reverseTasks.id, id), eq(reverseTasks.userId, userId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new Error("解析记录不存在");
  return toReverseTask(row);
}

export async function refineReverseTask(
  userId: number,
  input: { taskId: number; prompt: string; negativePrompt?: string; analysis?: Record<string, unknown> },
) {
  const rows = await db
    .select()
    .from(reverseTasks)
    .where(and(eq(reverseTasks.id, input.taskId), eq(reverseTasks.userId, userId)))
    .limit(1);
  const task = rows[0];
  if (!task) throw new Error("解析记录不存在");

  const [row] = await db
    .update(reverseTasks)
    .set({
      prompt: input.prompt,
      negativePrompt: input.negativePrompt ?? task.negativePrompt,
      analysis: input.analysis ?? task.analysis,
      status: "success",
      updateTime: new Date(),
    })
    .where(eq(reverseTasks.id, task.id))
    .returning();

  if (!row) throw new Error("保存失败");
  return {
    task_id: row.id,
    platform: row.platform,
    media_type: row.mediaType,
    operation: row.operation,
    status: row.status,
    prompt: row.prompt,
    negative_prompt: row.negativePrompt,
    analysis: row.analysis,
  };
}

/* -------------------------------- generation ------------------------------ */

function imagePlaceholder(prompt: string): string {
  return `https://trae-api-cn.mchost.guru/api/ide/v1/text_to_image?prompt=${encodeURIComponent(
    prompt.slice(0, 400) || "商业短视频封面，干净构图，高质量",
  )}&image_size=square_hd`;
}

function succeededAssets(type: string, prompt: string) {
  if (type === "image") {
    return [
      {
        url: imagePlaceholder(prompt),
        mime: "image/jpeg",
        file_name: "local-image.jpg",
      },
    ];
  }
  return [];
}

export function toGenerationRecord(
  row: typeof aiTasks.$inferSelect,
  type: "video" | "image" = row.type as "video" | "image",
  apiConfigName = "",
) {
  const options = (row.options ?? {}) as Record<string, unknown>;
  const configName =
    typeof options.api_config_name === "string" && options.api_config_name
      ? options.api_config_name
      : apiConfigName;
  return {
    id: row.id,
    user_id: row.userId,
    type,
    provider: row.provider,
    api_config_id: row.apiConfigId ?? null,
    api_config_name: configName,
    api_vendor: vendorLabelForProvider(row.provider),
    protocol: row.protocol ?? "",
    model: row.model ?? "",
    provider_task_id: row.providerTaskId,
    state: row.state === "queued" ? "running" : row.state,
    progress: row.progress,
    prompt: row.prompt,
    options,
    reference_urls: row.referenceUrls as string[],
    assets: row.assets as { url: string; mime?: string; file_name?: string }[],
    message: row.message,
    create_time: Math.floor(row.createTime.getTime() / 1000),
    update_time: Math.floor(row.updateTime.getTime() / 1000),
    cost: row.pointsCharged,
  };
}

export async function createGeneration(
  userId: number,
  input: {
    type: "video" | "image";
    prompt: string;
    provider?: string;
    options?: Record<string, unknown>;
    referenceUrls?: string[];
    negativePrompt?: string;
    idempotencyKey?: string;
    billing?: {
      points: number;
      scene: string;
      remark?: string;
      dynamicRules?: BillingDynamicRules;
      pricing?: MethodPricing;
      usage?: CostUsage;
    };
  },
) {
  const negativePrompt = (input.negativePrompt ?? "").trim();
  const videoConfig = input.type === "video" ? await findVideoConfig(input.provider ?? "") : null;
  const imageConfig = input.type === "image" ? await findImageConfig(input.provider ?? "") : null;
  const config = videoConfig ?? imageConfig;

  const estimatedPoints = input.billing
    ? input.billing.pricing
      ? prechargeMethodPoints(input.billing.pricing, input.billing.usage, new Date()).points
      : prechargeBillingPoints(input.billing.points, input.billing.dynamicRules, new Date()).points
    : 0;
  const projectId = Number(input.options?.project_id);
  const nodeId = Number(input.options?.node_id);
  const canvasOrigin = Number.isFinite(projectId) && projectId > 0;
  const recipeOption = typeof input.options?.recipe_key === "string" ? input.options.recipe_key.trim() : "";
  const productOption = Number(input.options?.product_id);
  const productOrigin = recipeOption.startsWith("products:") && Number.isFinite(productOption) && productOption > 0;
  // 画布有自己的 Run/Step 追踪，只为工具页/组合/漫剧/商品生产线等入口补建兼容 Run。
  const compat: LegacyRunHandle | null = canvasOrigin
    ? null
    : await beginLegacyRun({
        userId,
        legacyKind: "generation",
        recipeKey: productOrigin ? recipeOption : `generate:${input.type}`,
        productId: productOrigin ? Math.trunc(productOption) : undefined,
        inputs: {
          type: input.type,
          prompt: input.prompt.slice(0, 4_000),
          provider: input.provider ?? "",
          reference_urls: input.referenceUrls ?? [],
          options: input.options ?? {},
        },
        stepKey: `generate:${input.type}`,
        stepKind: input.type,
        stepStatus: "waiting_async",
        estimatedPoints,
      });

  try {
    if (!config) {
      const [row] = await db
        .insert(aiTasks)
        .values({
          userId,
          type: input.type,
          provider: "local",
          state: "running",
          progress: 5,
          prompt: input.prompt,
          options: {
            ...(input.options ?? {}),
            ...(negativePrompt ? { negative_prompt: negativePrompt } : {}),
            api_vendor: vendorLabelForProvider("local"),
          },
          referenceUrls: input.referenceUrls ?? [],
          source: canvasOrigin ? "canvas" : "tool",
          sourceId: canvasOrigin ? String(projectId) : "",
          nodeId: Number.isFinite(nodeId) && nodeId > 0 ? nodeId : null,
          runId: compat?.runId ?? null,
          message: "本地任务已创建",
        })
        .returning();
      if (!row) throw new Error("创建生成任务失败");

      const [updated] = await db
        .update(aiTasks)
        .set({ providerTaskId: String(row.id) })
        .where(eq(aiTasks.id, row.id))
        .returning();

      if (compat) {
        await attachLegacyStep(compat, row.id);
        await linkLegacyRecord({
          userId,
          runId: compat.runId,
          legacyKind: "generation",
          legacyId: row.id,
        });
      }

      return toGenerationRecord(updated ?? row, input.type);
    }

    const task = await enqueueTask({
      userId,
      type: input.type,
      provider: config.provider,
      apiConfigId: config.id,
      protocol: config.protocol ?? "",
      model: config.model,
      prompt: input.prompt,
      options: {
        ...(input.options ?? {}),
        ...(negativePrompt ? { negative_prompt: negativePrompt } : {}),
        api_config_id: config.id,
        api_config_name: config.name,
        api_vendor: vendorLabelForProvider(config.provider),
      },
      referenceUrls: input.referenceUrls ?? [],
      idempotencyKey: input.idempotencyKey,
      billing: input.billing,
      runId: compat?.runId ?? undefined,
    });

    if (compat) {
      await attachLegacyStep(compat, task.id);
      await linkLegacyRecord({
        userId,
        runId: compat.runId,
        legacyKind: "generation",
        legacyId: task.id,
      });
    }

    // 保留工具页/画布「创建即提交」的同步语义；失败时已完成退款再抛错。
    const submitted = await submitTaskNow(task.id, { throwOnFailure: true });
    return toGenerationRecord(submitted ?? task, input.type);
  } catch (cause) {
    if (compat) {
      await completeLegacyRun({
        userId,
        runId: compat.runId,
        stepId: compat.stepId,
        status: "failed",
        error: cause instanceof Error ? cause.message : "生成任务失败",
      });
    }
    throw cause;
  }
}

/** 本地占位执行：约 8 秒后判定成功，图片任务返回占位图。 */
async function settleGeneration(row: typeof aiTasks.$inferSelect) {
  if (row.state !== "running") return row;

  const elapsed = Date.now() - row.createTime.getTime();
  if (elapsed < 4_000) {
    const progress = 35;
    await db.update(aiTasks).set({ progress, updateTime: new Date() }).where(eq(aiTasks.id, row.id));
    return { ...row, progress };
  }
  if (elapsed < 8_000) {
    const progress = 75;
    await db.update(aiTasks).set({ progress, updateTime: new Date() }).where(eq(aiTasks.id, row.id));
    return { ...row, progress };
  }

  const assets = succeededAssets(row.type, row.prompt);
  const message =
    row.type === "video"
      ? "本地模式：视频生成未接入外部模型，接入后即可输出真实视频。"
      : "本地模式：已返回占位图片，接入图片模型后会替换为真实结果。";
  const now = new Date();
  const [updated] = await db
    .update(aiTasks)
    .set({
      state: "succeeded",
      progress: 100,
      assets,
      message,
      finishedAt: now,
      updateTime: now,
    })
    .where(eq(aiTasks.id, row.id))
    .returning();

  if (updated?.runId) {
    try {
      const { onAiTaskFinished } = await import("@/server/runs/resume");
      await onAiTaskFinished(updated);
    } catch (cause) {
      console.error(`[legacy-run] resume run ${updated.runId} failed:`, cause);
    }
  }

  return updated ?? row;
}

async function settleProviderGeneration(row: typeof aiTasks.$inferSelect) {
  if (row.state !== "running") return row;
  const updated = await pollTaskNow(row.id);
  return updated ?? row;
}

async function settleRecord(row: typeof aiTasks.$inferSelect) {
  return row.provider === "local" ? settleGeneration(row) : settleProviderGeneration(row);
}

/** 画布轮询时推动服务商任务：仅处理仍在运行且超过节流间隔的记录。 */
export async function settleGenerationRecord(
  id: number,
  minIdleMs = 0,
): Promise<typeof aiTasks.$inferSelect | null> {
  const rows = await db.select().from(aiTasks).where(eq(aiTasks.id, id)).limit(1);
  const row = rows[0];
  if (!row || row.state !== "running") return row ?? null;
  if (Date.now() - row.updateTime.getTime() < minIdleMs) return row;
  return settleRecord(row);
}

export async function getGenerationStatus(
  userId: number,
  type: "video" | "image",
  taskId: string,
) {
  const numeric = Number(taskId);
  const rows = await db
    .select()
    .from(aiTasks)
    .where(
      and(
        eq(aiTasks.userId, userId),
        Number.isFinite(numeric) && numeric > 0
          ? eq(aiTasks.id, numeric)
          : eq(aiTasks.providerTaskId, taskId),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) throw new Error("生成任务不存在");

  const settled = await settleRecord(row);
  return {
    id: settled.id,
    type,
    provider: settled.provider,
    provider_task_id: settled.providerTaskId,
    state: settled.state,
    progress: settled.progress,
    message: settled.message,
    assets: settled.assets,
  };
}

export async function listGenerationRecords(
  userId: number,
  page: number,
  limit: number,
  type = "",
) {
  const conditions = [eq(aiTasks.userId, userId)];
  if (type === "video" || type === "image") conditions.push(eq(aiTasks.type, type));
  const where = and(...conditions);
  const offset = (page - 1) * limit;

  const [rows, totals] = await Promise.all([
    db
      .select()
      .from(aiTasks)
      .where(where)
      .orderBy(desc(aiTasks.createTime), desc(aiTasks.id))
      .limit(limit)
      .offset(offset),
    db.select({ value: sql<number>`count(*)::int` }).from(aiTasks).where(where),
  ]);

  const total = Number(totals[0]?.value ?? 0);
  return {
    list: rows.map((row) => toGenerationRecord(row)),
    total,
    page,
    limit,
    total_pages: Math.max(1, Math.ceil(total / limit)),
  };
}

export async function getGenerationRecord(userId: number, id: number) {
  const rows = await db
    .select()
    .from(aiTasks)
    .where(and(eq(aiTasks.id, id), eq(aiTasks.userId, userId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new Error("生成记录不存在");
  const settled = await settleRecord(row);
  return toGenerationRecord(settled);
}

export async function deleteGenerationRecord(userId: number, id: number) {
  await db
    .delete(aiTasks)
    .where(and(eq(aiTasks.id, id), eq(aiTasks.userId, userId)));
}
