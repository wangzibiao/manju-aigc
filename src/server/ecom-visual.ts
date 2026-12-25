import {
  aspectForRole,
  ecommercePlatformById,
  limitRoles,
  rolesForScope,
  scopeLabel,
  type EcomPlan,
  type EcomPlanItem,
  type EcomPlanningTrace,
  type EcomPlanRequest,
  type EcomPlanResponse,
  type EcomRole,
  type EcommercePlatform,
  type EcomTextMode,
} from "@/lib/ecommerce-visual";
import { analyzeImageWithVision, generateReverseCopy, optionalScene, parseJsonLoose } from "@/server/ai";
import { callSkillModel } from "@/server/runs/execute";
import { renderTemplate } from "@/server/skills/template";
import { getActiveSkillVersion, getSkillBySlug } from "@/server/skills/versioning";

const MAX_REFERENCES = 5;
const VISION_LIMIT = 3;
const MAX_PROMPT = 4_000;

export type EcomPlanCallContext = {
  runId?: number | null;
  stepKey?: string;
};

type PlannerOutcome = {
  raw: string;
  data: Record<string, unknown> | null;
  trace: EcomPlanningTrace;
};

async function runPlannerSkill(input: {
  userId: number;
  runId: number | null;
  stepKey: string;
  values: Record<string, unknown>;
  onPrepared?: (trace: EcomPlanningTrace) => void;
}): Promise<PlannerOutcome | null> {
  const skill = await getSkillBySlug("ecom_visual_planner");
  if (!skill) return null;
  const active = await getActiveSkillVersion(skill.id);
  if (!active) return null;
  const version = active.version;
  const inputSchema = recordOf(version.inputSchema);
  const properties = recordOf(inputSchema.properties);
  const systemPrompt = version.systemPrompt.trim();
  const userPrompt = renderTemplate(version.userPromptTemplate, {
    inputs: input.values,
    declaredInputs: new Set(Object.keys(properties)),
  });
  const trace: EcomPlanningTrace = {
    source: "skill",
    skillSlug: skill.slug,
    skillVersion: version.version,
    skillVersionId: version.id,
    capabilityScene: "copy_generate",
    systemPrompt,
    userPrompt,
  };
  input.onPrepared?.(trace);
  const raw = await callSkillModel({
    systemPrompt,
    userPrompt,
    version,
    userId: input.userId,
    runId: input.runId ?? undefined,
    stepKey: input.stepKey,
  });
  const parsed = parseJsonLoose(raw);
  return {
    raw,
    data: parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null,
    trace: { ...trace, rawOutput: raw },
  };
}

const FALLBACK_NOTICE =
  "后台未启用文案生成接口，已用内置电商模板生成方案；初始化并发布电商视觉规划 Skill 后可启用版本化规划。";

const SKILL_GUIDE = [
  "你是电商视觉策划与生图提示词工程师，遵循 ecommerce-visual-copywriting 方法。",
  "工作顺序：确认商品身份 → 建立证据账本 → 选择成交驱动力 → 锁定统一视觉风格 → 逐图拆解 → 输出自包含提示词。",
  "硬性规则：",
  "1. 商品身份优先。先确认商品名、品类、形态、材质、数量与包装；不能凭想象改写商品事实。",
  "2. 证据账本。只使用用户填写、图片可见或常识可确认的信息；资质、检测报告、销量、排名、价格、赠品、优惠、功效、绝对化用语（第一、顶级、100%、治愈等）一律不得编造；缺少依据的卖点降级为可感知的视觉或使用体验。",
  "3. 成交驱动力。说明本套图主打哪一种驱动力（视觉吸引力 / 痛点解决 / 参数性能 / 信任证明 / 情绪价值 / 价格权益），以及 Top 3 购买理由。",
  "4. 风格锁。整套图必须共享商品身份、构图逻辑、色彩、光影、字体层级、背景与参考图还原度；不同卡片只改变叙事任务，不改变商品外观。",
  "5. 逐图脚本。主图顺序：KV1 商品识别 → KV2 核心利益 → KV3 信任证据 → KV4 使用场景 → KV5 规格选择；详情页顺序：承接首屏 → 核心利益 → 机制/材质/工艺 → 场景代入 → 证据与规格。每张图只承担一个决策任务。",
  "6. 文字策略。默认画面不生成文字，留出干净留白由后期排版；若平台允许且用户允许模型出字，只渲染极短标题，禁止长篇段落。画面文字必须使用平台对应语言。",
  "7. 提示词必须自包含：写明商品、画面主体、构图、机位、光线、背景、材质细节、风格、比例与一致性要求；不得使用占位符或「同上」等指代。",
  "8. 负向提示词列出该图必须避免的问题：文字乱码、商品变形、多余物品、虚假认证、夸大功效、前后对比造假等。",
  "9. 输出严格 JSON，不要 Markdown 代码块或解释。",
].join("\n");

function outputContract(platform: EcommercePlatform, roles: EcomRole[], textMode: EcomTextMode): string {
  const language = platform.language === "en" ? "英文" : "中文";
  const copyLimit = platform.language === "en" ? "headline ≤ 8 个英文单词" : "headline ≤ 12 个汉字";
  return [
    `平台：${platform.label}；本次产出 ${roles.length} 张图`,
    `平台规则：${platform.playbook}`,
    `平台画面要求：${platform.visual}`,
    `平台文案要求：${platform.copyGuide}`,
    `画面文字策略：${textMode === "model" ? "允许模型在画面内渲染极短标题（仍以清晰、无错别字为前提）" : "默认不生成画面文字，留白交由后期排版"}`,
    `逐图角色（按顺序，共 ${roles.length} 张）：`,
    ...roles.map(
      (role, index) =>
        `${index + 1}. ${role.role} / ${role.title}：视觉任务=${role.task}；执行要点=${role.hint}`,
    ),
    "只输出 JSON，字段如下：",
    JSON.stringify(
      {
        product_name: "确认后的商品名，无法确认时写「待确认商品」",
        naming_source: "user | image | unknown",
        summary: "一句话商品定位",
        audience: "目标人群",
        driving_force: "成交驱动力与 Top3 购买理由",
        style_lock: {
          product_identity: "商品身份与必须保留的细节",
          composition: "统一构图逻辑",
          lighting: "光影",
          color: "色彩",
          typography: "文字层级与留白",
          background: "背景",
          reference_fidelity: "参考图还原要求",
          negative_constraints: "整套图统一规避项",
        },
        assumptions: ["使用的默认假设"],
        blocked: ["因缺少证据而不写的卖点或声明"],
        cards: [
          {
            role: "KV1 / M1 等角色代码",
            title: "卡片标题",
            task: "本图要解决的决策任务",
            headline: `图内主标题（中文或英文，${copyLimit}；默认留白模式下仅作为排版建议）`,
            subs: ["最多 2 条副文案，每条简短"],
            note: "设计说明或证据备注",
            image_prompt: "自包含的生图提示词，中文描述画面（跨境平台仍用中文描述画面，图内文字语言按平台）",
            negative_prompt: "该图负向提示词",
            evidence: "本图使用的证据；无证据时说明以视觉呈现为主",
          },
        ],
      },
      null,
      2,
    ),
    `cards 必须正好 ${roles.length} 张，顺序与角色列表一致；所有文案使用${language}；不要添加额外字段。`,
  ]
    .filter(Boolean)
    .join("\n");
}

function cleanText(value: unknown, max = MAX_PROMPT): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/```[a-z]*\n?/gi, "")
    .replace(/^\s*(image[_ ]?prompt|prompt|negative[_ ]?prompt|提示词|负向提示词)\s*[:：]\s*/i, "")
    .replace(/\r/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim()
    .slice(0, max);
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join("；");
  return "";
}

function listOf(value: unknown, max = 6): string[] {
  const raw = Array.isArray(value) ? value : textOf(value).split(/[；;\n]/);
  const list = raw.map((item) => textOf(item)).filter(Boolean);
  return Array.from(new Set(list)).slice(0, max);
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function clip(value: string, max: number): string {
  const chars = Array.from(value.trim());
  return chars.length > max ? chars.slice(0, max).join("") : chars.join("");
}

function uniqueUrls(urls: string[]): string[] {
  return Array.from(
    new Set(urls.filter((url): url is string => typeof url === "string" && /^https?:\/\//i.test(url))),
  ).slice(0, MAX_REFERENCES);
}

/** 视觉识别失败不阻断方案生成，只降级为无图片描述。 */
async function safeAnalyze(
  url: string,
  userId: number,
  runId?: number | null,
  stepKey = "ecom_plan",
): Promise<string> {
  try {
    const result = await optionalScene(
      "vision_analyze",
      (config, report) => analyzeImageWithVision(config, url, report),
      { userId, capability: "vision.analyze", runId: runId ?? null, stepKey },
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
        .slice(0, 600);
    }
    return result.raw.trim().slice(0, 600);
  } catch {
    return "";
  }
}

function baseNegative(platform: EcommercePlatform, textMode: EcomTextMode): string[] {
  const zh = [
    "水印",
    "二维码",
    "乱码文字",
    "拼写错误",
    "多余文字",
    "促销贴纸",
    "伪造认证标识",
    "虚假前后对比",
    "夸大功效",
    "商品变形",
    "商品结构与数量错误",
    "重复主体",
    "低清晰度",
    "模糊",
    "透视畸变",
    "多余手指",
  ];
  const en = [
    "watermark",
    "QR code",
    "gibberish text",
    "misspelled text",
    "extra text",
    "promotional sticker",
    "fake certification badge",
    "fake before/after comparison",
    "exaggerated effect claims",
    "distorted product",
    "wrong product structure or quantity",
    "duplicated subject",
    "low resolution",
    "blurry",
    "perspective distortion",
    "extra fingers",
  ];
  const list = platform.language === "en" ? en : zh;
  if (textMode === "blank") {
    list.unshift(...(platform.language === "en" ? ["any text", "letters", "numbers"] : ["画面文字", "字母", "数字"]));
  }
  return list;
}

function mergeNegative(platform: EcommercePlatform, textMode: EcomTextMode, extra: string): string {
  const seen = new Set<string>();
  const all = [...baseNegative(platform, textMode), ...extra.split(/[,，;；\n]/)];
  const result: string[] = [];
  for (const item of all) {
    const value = item.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result.join("、");
}

function textClause(platform: EcommercePlatform, textMode: EcomTextMode, headline: string, subs: string[]): string {
  const isEn = platform.language === "en";
  if (textMode === "model" && headline) {
    const sub = subs[0] ? (isEn ? ` and one short subline "${subs[0]}"` : `，副文案可为「${subs[0]}」`) : "";
    return isEn
      ? `Render only the short headline "${headline}"${sub} in clean correct typography; no other text, no gibberish, no watermark.`
      : `画面内只渲染短标题「${headline}」${sub}，字体规整、无错别字；不要出现其他文字、水印或乱码。`;
  }
  return isEn
    ? "Do not render any text, letters, numbers, watermark, QR code or promotional badge; keep clean negative space for typography added later."
    : "画面内不要出现任何文字、字母、数字、水印、二维码或促销标贴；按排版留出干净留白，文案由后期添加。";
}

function referenceClause(platform: EcommercePlatform): string {
  return platform.language === "en"
    ? "Strictly preserve the uploaded product's shape, material, color, logo, structure and quantity; do not invent a different product, brand, certification, price, gift or benefit."
    : "严格保持上传商品图的外观、材质、颜色、logo、结构与数量，不改变商品身份；不添加未提供的品牌、认证、价格、赠品或优惠信息。";
}

function styleLockText(style: Record<string, unknown>): string {
  const labels: [string, string][] = [
    ["product_identity", "商品身份"],
    ["composition", "构图"],
    ["lighting", "光影"],
    ["color", "色彩"],
    ["typography", "文字与留白"],
    ["background", "背景"],
    ["reference_fidelity", "参考还原"],
  ];
  return labels
    .map(([key, label]) => {
      const value = cleanText(style[key], 300);
      return value ? `${label}：${value}` : "";
    })
    .filter(Boolean)
    .join("；");
}

function fillPlaceholders(text: string, input: EcomPlanRequest, productName: string): string {
  const sellingPoints = input.sellingPoints.trim() || "（未提供）";
  const audience = input.audience.trim() || "（未提供）";
  return text
    .replace(/[\[【{（(]\s*(商品名?|产品名?|product[_ ]?name)\s*[\]】}）)]/gi, productName)
    .replace(/[\[【{（(]\s*(卖点|selling[_ ]?points?)\s*[\]】}）)]/gi, sellingPoints)
    .replace(/[\[【{（(]\s*(人群|audience)\s*[\]】}）)]/gi, audience);
}

function headlineFor(role: EcomRole, platform: EcommercePlatform, productName: string, features: string[]): string {
  const isEn = platform.language === "en";
  if (["kv1", "m1", "hero", "pdp1"].includes(role.key)) return productName;
  const fallback: Record<string, [string, string]> = {
    kv1: [productName, "product name"],
    kv2: [features[0] || "核心利益", "core benefit"],
    kv3: ["看得见的细节", "visible quality"],
    kv4: ["真实使用场景", "real-life use"],
    kv5: ["规格与到手内容", "size and contents"],
    m1: [productName, "product name"],
    m2: [features[0] || "核心利益", "core benefit"],
    m3: ["材质与工艺", "material and craft"],
    m4: ["真实使用", "real usage"],
    m5: ["规格与选择", "specs and choice"],
    hero: [productName, "product name"],
    benefit: [features[0] || "One clear benefit", "one clear benefit"],
    proof: ["Real visible quality", "real visible quality"],
    scene: ["Everyday use", "everyday use"],
    spec: ["Size and contents", "size and contents"],
    pdp1: [productName, "product name"],
    pdp2: [features[0] || "Key benefits", "key benefits"],
    pdp3: ["Material and mechanism", "material and mechanism"],
    pdp4: ["Real usage", "real usage"],
    pdp5: ["Specs and what's included", "specs and what's included"],
  };
  const pair = fallback[role.key] ?? [role.title, role.title];
  return isEn ? pair[1] : pair[0];
}

function fallbackItem(
  role: EcomRole,
  platform: EcommercePlatform,
  input: EcomPlanRequest,
  productName: string,
  features: string[],
  textMode: EcomTextMode,
): EcomPlanItem {
  const isEn = platform.language === "en";
  const audience = input.audience.trim();
  const headline = clip(
    headlineFor(role, platform, productName, features),
    isEn ? 40 : 12,
  );
  const subs = features.slice(0, 2).map((item) => clip(item, isEn ? 60 : 18));
  const aspectRatio = aspectForRole(platform, role);
  const details = [
    input.requirement.trim(),
    input.styleNote.trim(),
    role.hint,
    platform.visual,
  ]
    .filter(Boolean)
    .join("；");

  const prompt = [
    `电商${platform.label} · ${role.role}「${role.title}」：${role.task}。`,
    `商品：${productName}${audience ? `；目标人群：${audience}` : ""}${features.length ? `；卖点依据：${features.join("；")}` : ""}。`,
    details ? `画面要求：${details}。` : "",
    platform.language === "en"
      ? "Clean commercial product photography, accurate scale, consistent product identity, realistic contact shadows."
      : "干净克制的商业产品摄影，主体清晰、比例准确、接触阴影真实，色调与商品调性一致。",
    textClause(platform, textMode, headline, subs),
    referenceClause(platform),
    `画幅 ${aspectRatio}，高清晰度。`,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    id: role.key,
    role: role.role,
    title: role.title,
    task: role.task,
    prompt,
    negativePrompt: mergeNegative(platform, textMode, ""),
    copy: {
      headline,
      subs,
      note: isEn ? "Built from the local platform template." : "由本地平台模板生成，未调用文案模型。",
    },
    aspectRatio,
    resolution: "2k",
    evidence: "",
    warnings: [],
  };
}

function cardsOf(data: Record<string, unknown>): Record<string, unknown>[] {
  const candidates: unknown[] = [
    data.cards,
    data.items,
    data.storyboard,
    data.images,
    recordOf(data.plan).cards,
    recordOf(data.result).cards,
    recordOf(data.data).cards,
  ];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate.map((item) => recordOf(item));
  }
  return [];
}

function cardField(card: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const value = card[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

function matchCard(cards: Record<string, unknown>[], role: EcomRole, index: number): Record<string, unknown> {
  const token = role.role.toLowerCase();
  const key = role.key.toLowerCase();
  return (
    cards.find((card) => textOf(card.role).toLowerCase() === token) ??
    cards.find((card) => textOf(card.id).toLowerCase() === key) ??
    cards.find((card) => textOf(card.role).toLowerCase().includes(key)) ??
    cards[index] ??
    {}
  );
}

function normalizeItem(
  card: Record<string, unknown>,
  role: EcomRole,
  platform: EcommercePlatform,
  input: EcomPlanRequest,
  productName: string,
  features: string[],
  styleLock: string,
  textMode: EcomTextMode,
  fallback: EcomPlanItem,
): EcomPlanItem {
  const isEn = platform.language === "en";
  const warnings: string[] = [];

  const rawHeadline = cleanText(cardField(card, ["headline", "title", "main_title"]), 200);
  const headline = clip(rawHeadline || fallback.copy.headline, isEn ? 40 : 12);
  const subs = listOf(cardField(card, ["subs", "support", "subcopy", "secondary", "subheadline"]), 3)
    .map((item) => clip(item, isEn ? 60 : 18))
    .slice(0, 2);
  const note = cleanText(cardField(card, ["note", "design_note", "rationale"]), 300);

  if (/第一品牌|国家级|顶级|100%|包治|治愈|治疗|销量第一|排名第一|最低价/.test(`${headline}${subs.join("")}`)) {
    warnings.push("文案含未证实的绝对化或功效表述，出图前请核对证据");
  }

  const rawPrompt = fillPlaceholders(
    cleanText(cardField(card, ["image_prompt", "prompt", "generation_prompt"]), MAX_PROMPT),
    input,
    productName,
  );
  const usable = rawPrompt && Array.from(rawPrompt).length >= 24 ? rawPrompt : fallback.prompt;
  if (usable === fallback.prompt) warnings.push("模型未返回可用画面提示词，已使用本地模板补全");

  const styleLine = styleLock ? `统一风格：${styleLock}。` : "";
  const aspectRatio = aspectForRole(platform, role);
  const forcedBlank = platform.id === "amazon" && role.key === "hero";
  if (forcedBlank && textMode === "model") {
    warnings.push("Amazon 主图不建议带文字，已按留白处理");
  }

  const prompt = [
    `电商${platform.label} · ${role.role} ${role.title}。`,
    `视觉任务：${(cleanText(cardField(card, ["task", "visual_task", "goal"]), 200) || role.task).replace(/[。.！!]+$/, "")}。`,
    `商品：${productName}${input.audience.trim() ? `；目标人群：${input.audience.trim()}` : ""}${
      features.length ? `；卖点依据：${features.join("；")}` : ""
    }。`,
    styleLine,
    `画面内容：${usable}`,
    `平台要求：${platform.visual}。`,
    textClause(platform, forcedBlank ? "blank" : textMode, headline, subs),
    referenceClause(platform),
    `画幅 ${aspectRatio}，主体清晰、细节完整，商业摄影质感。`,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    id: role.key,
    role: role.role,
    title: cleanText(cardField(card, ["title", "name"]), 40) || role.title,
    task: cleanText(cardField(card, ["task", "visual_task", "goal"]), 300) || role.task,
    prompt,
    negativePrompt: mergeNegative(
      platform,
      forcedBlank ? "blank" : textMode,
      cleanText(cardField(card, ["negative_prompt", "negative", "avoid"]), 800),
    ),
    copy: {
      headline,
      subs: subs.length ? subs : fallback.copy.subs,
      note,
    },
    aspectRatio,
    resolution: "2k",
    evidence: cleanText(cardField(card, ["evidence", "proof", "supporting_evidence"]), 300),
    warnings,
  };
}

function fallbackPlan(
  platform: EcommercePlatform,
  roles: EcomRole[],
  input: EcomPlanRequest,
  productName: string,
  features: string[],
  notice: string,
  namingSource: EcomPlan["namingSource"],
): EcomPlan {
  const assumptions: string[] = [];
  if (!input.productName.trim()) assumptions.push("未填写商品名，已按图片与需求推断，出图前请确认商品名");
  if (!input.audience.trim()) assumptions.push("未填写目标人群，已按常见使用场景推断");
  if (!input.sellingPoints.trim()) assumptions.push("未提供明确卖点，画面以商品识别与场景呈现为主");
  assumptions.push("未提供资质、检测、销量或价格信息，方案中不出现此类证明");
  if (input.textMode === "blank") assumptions.push("画面内文字默认留白，文案由后期排版添加");

  return {
    platform: platform.id,
    platformLabel: platform.label,
    scope: input.scope,
    mode: "fallback",
    notice,
    productName,
    namingSource,
    drivingForce: features.length ? "以商品可视卖点与使用场景为主" : "以商品识别与使用场景为主",
    audience: input.audience.trim() || "未提供，按大众使用场景推断",
    styleLock: [platform.visual, input.styleNote.trim(), "干净克制、真实可信、统一商品身份"]
      .filter(Boolean)
      .join("；"),
    items: roles.map((role) =>
      fallbackItem(role, platform, input, productName, features, input.textMode),
    ),
    assumptions,
    blocked: ["资质 / 检测报告 / 销量排名 / 价格赠品 / 医疗功效（未提供依据）"],
  };
}

function placeholderName(platform: EcommercePlatform): string {
  return platform.language === "en" ? "Product to confirm" : "待确认商品";
}

export async function buildEcomPlan(
  userId: number,
  input: EcomPlanRequest,
  context: EcomPlanCallContext = {},
): Promise<EcomPlanResponse> {
  const platform = ecommercePlatformById(input.platform);
  const roles = limitRoles(rolesForScope(platform, input.scope), input.limit || 10);
  const referenceUrls = uniqueUrls(input.imageUrls ?? []);
  const runId = context.runId ?? null;
  const stepKey = context.stepKey?.trim() || "ecom_plan";

  const requirement = input.requirement.trim().slice(0, 2_000);
  if (!input.productName.trim() && !requirement && !referenceUrls.length) {
    throw Object.assign(new Error("请先上传商品图或填写商品信息"), { status: 400 });
  }

  const vision = (
    await Promise.all(
      referenceUrls.slice(0, VISION_LIMIT).map((url) => safeAnalyze(url, userId, runId, stepKey)),
    )
  )
    .filter(Boolean)
    .join("；");

  const userProvidedName = input.productName.trim();
  const features = listOf(input.sellingPoints || requirement);
  const productName = userProvidedName || placeholderName(platform);

  const imageLines = [
    `商品图识别：${vision || "未获得图片描述"}`,
    userProvidedName ? `用户填写的商品名：${userProvidedName}` : "用户未填写商品名",
    input.audience.trim() ? `目标人群：${input.audience.trim()}` : "",
    input.sellingPoints.trim() ? `用户提供的卖点：${input.sellingPoints.trim()}` : "",
    input.styleNote.trim() ? `风格偏好：${input.styleNote.trim()}` : "",
    requirement ? `需求描述：${requirement}` : "",
    `图片数量：${referenceUrls.length} 张，生成时必须保持与上传商品图一致`,
  ].filter(Boolean);

  const operationLabel = `电商视觉方案（${platform.label} / ${scopeLabel(input.scope)}）`;
  const contract = outputContract(platform, roles, input.textMode);
  let planningTrace: EcomPlanningTrace | undefined;
  const copy = await (async () => {
    try {
      const skillResult = await runPlannerSkill({
        userId,
        runId,
        stepKey,
        onPrepared: (trace) => {
          planningTrace = trace;
        },
        values: {
          operation: operationLabel,
          productName: userProvidedName,
          audience: input.audience.trim(),
          sellingPoints: input.sellingPoints.trim(),
          styleNote: input.styleNote.trim(),
          requirement,
          visionSummary: vision,
          imageCount: String(referenceUrls.length),
          outputContract: `${contract}\n本次参考图与用户输入：\n${imageLines.join("\n")}`,
        },
      });
      if (skillResult) {
        planningTrace = skillResult.trace;
        return { raw: skillResult.raw, data: skillResult.data };
      }

      const legacy = await optionalScene(
        "copy_generate",
        async (config, report) => {
          const result = await generateReverseCopy(
            config,
            {
              operationLabel,
              guide: SKILL_GUIDE,
              source: imageLines.join("\n"),
              mediaType: referenceUrls.length ? "image" : "text",
              mediaSummary: vision,
              schema: contract,
            },
            report,
          );
          planningTrace = {
            source: "legacy_prompt",
            capabilityScene: "copy_generate",
            systemPrompt: "你是资深短视频内容策划，只输出 JSON，不要输出 Markdown 代码块或解释。",
            userPrompt: [
              `任务类型：${operationLabel}`,
              `分析要求：${SKILL_GUIDE}`,
              `素材类型：${referenceUrls.length ? "image" : "text"}`,
              `素材来源：${imageLines.join("\n")}`,
              `素材解析：${vision}`,
              contract,
            ].join("\n"),
            rawOutput: result.raw,
            note: "尚未执行已发布的 ecom_visual_planner Skill；请在后台初始化电商视觉 Skill 并确认有可用发布版本。",
          };
          return result;
        },
        { userId, capability: "text.generate", runId, stepKey },
      );
      return legacy;
    } catch (cause: unknown) {
      const reason = cause instanceof Error ? cause.message.slice(0, 120) : "未知错误";
      return { failed: true as const, reason };
    }
  })();

  if (!copy || "failed" in copy) {
    const notice =
      copy && "failed" in copy
        ? `文案模型调用失败（${copy.reason}），已用内置模板生成方案。`
        : FALLBACK_NOTICE;
    return {
      plan: fallbackPlan(
        platform,
        roles,
        input,
        productName,
        features,
        notice,
        userProvidedName ? "user" : vision ? "image" : "unknown",
      ),
      referenceUrls,
      planningTrace: planningTrace
        ? { ...planningTrace, note: planningTrace.note ?? notice }
        : {
            source: "fallback",
            capabilityScene: "copy_generate",
            systemPrompt: "",
            userPrompt: "",
            note: notice,
          },
    };
  }

  const data = recordOf(copy.data);
  const rawCards = cardsOf(data);
  if (!rawCards.length) {
    return {
      plan: fallbackPlan(
        platform,
        roles,
        input,
        productName,
        features,
        "文案模型未返回可用卡片，已用内置模板生成方案。",
        userProvidedName ? "user" : vision ? "image" : "unknown",
      ),
      referenceUrls,
      planningTrace: planningTrace
        ? { ...planningTrace, note: planningTrace.note ?? "文案模型未返回可用卡片，使用内置模板补全。" }
        : {
            source: "fallback",
            capabilityScene: "copy_generate",
            systemPrompt: "",
            userPrompt: "",
            note: "文案模型未返回可用卡片，使用内置模板补全。",
          },
    };
  }

  const modelName = cleanText(data.product_name ?? data.product ?? data.name, 80);
  const finalName = userProvidedName || modelName || placeholderName(platform);
  const namingSource: EcomPlan["namingSource"] = userProvidedName
    ? "user"
    : modelName
      ? "image"
      : "unknown";
  const finalFeatures = listOf(data.features ?? data.selling_points ?? data.key_points, 6);

  const style = recordOf(data.style_lock ?? data.styleLock ?? data.style);
  const styleLock = styleLockText(style);

  const items = roles.map((role, index) => {
    const fallback = fallbackItem(role, platform, input, finalName, finalFeatures.length ? finalFeatures : features, input.textMode);
    return normalizeItem(
      matchCard(rawCards, role, index),
      role,
      platform,
      input,
      finalName,
      finalFeatures.length ? finalFeatures : features,
      styleLock,
      input.textMode,
      fallback,
    );
  });

  if (rawCards.length < roles.length) {
    items[items.length - 1]?.warnings.push(
      `模型仅返回 ${rawCards.length} 张卡片，其余已用本地模板补全`,
    );
  }

  const assumptions = listOf(data.assumptions ?? data.notes, 6);
  if (!input.productName.trim()) assumptions.push("商品名依据图片与需求推断，出图前请确认");
  assumptions.push("未提供资质、检测、销量或价格信息，方案中不出现此类证明");
  if (input.textMode === "blank") assumptions.push("画面内文字默认留白，文案由后期排版添加");

  const plan: EcomPlan = {
    platform: platform.id,
    platformLabel: platform.label,
    scope: input.scope,
    mode: "skill",
    notice: `已按 ${platform.label} 平台规则生成 ${items.length} 张图的提示词，可直接生图或先改提示词。`,
    productName: finalName,
    namingSource,
    drivingForce:
      cleanText(data.driving_force ?? data.driving_force_summary ?? data.strategy, 500) ||
      "以商品识别与核心使用价值为主",
    audience: cleanText(data.audience, 200) || input.audience.trim() || "未提供，按大众使用场景推断",
    styleLock: styleLock || [platform.visual, input.styleNote.trim()].filter(Boolean).join("；"),
    items,
    assumptions: Array.from(new Set(assumptions)).slice(0, 8),
    blocked: listOf(data.blocked ?? data.forbidden_claims ?? data.compliance_notes, 6),
  };

  return { plan, referenceUrls, planningTrace };
}
