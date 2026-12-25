export type EcommercePlatformGroup = "domestic" | "crossborder";

export type EcommercePlatformId =
  | "taobao"
  | "jd"
  | "pdd"
  | "douyin_shop"
  | "xiaohongshu"
  | "wechat_store"
  | "kuaishou"
  | "moments"
  | "amazon"
  | "shopify"
  | "tiktok_shop"
  | "temu"
  | "shopee"
  | "lazada";

export type EcomScope = "main" | "detail" | "both";

export type EcomTextMode = "blank" | "model";

export type EcomRole = {
  key: string;
  role: string;
  title: string;
  task: string;
  hint: string;
};

export type EcommercePlatform = {
  id: EcommercePlatformId;
  label: string;
  shortLabel: string;
  group: EcommercePlatformGroup;
  language: "zh" | "en";
  copyLabel: string;
  copyGuide: string;
  visual: string;
  playbook: string;
  mainAspect: string;
  detailAspect: string;
  mainRoles: EcomRole[];
  detailRoles: EcomRole[];
};

export type EcomPlanItem = {
  id: string;
  role: string;
  title: string;
  task: string;
  prompt: string;
  negativePrompt: string;
  copy: {
    headline: string;
    subs: string[];
    note: string;
  };
  aspectRatio: string;
  resolution: string;
  evidence: string;
  warnings: string[];
};

export type EcomPlan = {
  platform: EcommercePlatformId;
  platformLabel: string;
  scope: EcomScope;
  mode: "skill" | "fallback";
  notice: string;
  productName: string;
  namingSource: "user" | "image" | "unknown";
  drivingForce: string;
  audience: string;
  styleLock: string;
  items: EcomPlanItem[];
  assumptions: string[];
  blocked: string[];
};

export type EcomPlanResponse = {
  plan: EcomPlan;
  referenceUrls: string[];
  planningTrace?: EcomPlanningTrace;
  billing?: {
    tool: string;
    points: number;
    refunded: boolean;
  };
};

export type EcomPlanningTrace = {
  source: "skill" | "legacy_prompt" | "fallback";
  skillSlug?: string;
  skillVersion?: number;
  skillVersionId?: number;
  capabilityScene: string;
  systemPrompt: string;
  userPrompt: string;
  rawOutput?: string;
  note?: string;
};

export type EcomPlanRequest = {
  platform: EcommercePlatformId;
  scope: EcomScope;
  limit: number;
  productName: string;
  audience: string;
  sellingPoints: string;
  styleNote: string;
  requirement: string;
  textMode: EcomTextMode;
  imageUrls: string[];
};

export const DOMESTIC_MAIN_ROLES: EcomRole[] = [
  {
    key: "kv1",
    role: "KV1",
    title: "主图·商品识别",
    task: "让陌生用户第一眼认出这是什么商品",
    hint: "商品主体完整、真实比例、识别性形态清楚；主标题写商品名/品类，卖点放第二层或省略；背景干净，光线通透",
  },
  {
    key: "kv2",
    role: "KV2",
    title: "主图·核心利益",
    task: "把最重要的参数或功能翻译成用户收益",
    hint: "只讲一个主要购买理由；用可核实的使用收益表达，不堆产品构造；商品仍是第一视觉落点",
  },
  {
    key: "kv3",
    role: "KV3",
    title: "主图·信任证据",
    task: "用真实证据降低购买顾虑",
    hint: "展示材质、工艺、包装或细节的真实特写；只表现用户已提供的证据，不虚构检测、认证、销量或排名",
  },
  {
    key: "kv4",
    role: "KV4",
    title: "主图·使用场景",
    task: "让目标用户看到自己的使用场景",
    hint: "真实生活场景，商品比例与用途准确；人物与道具服务商品识别，不抢主体；避免虚假前后对比",
  },
  {
    key: "kv5",
    role: "KV5",
    title: "主图·规格选择",
    task: "讲清规格、组合或适用条件，降低选择成本",
    hint: "规格、件数、适配关系或到手内容清楚；不写未确认的价格、赠品、折扣或库存信息",
  },
];

export const DOMESTIC_DETAIL_ROLES: EcomRole[] = [
  {
    key: "m1",
    role: "M1",
    title: "详情·承接首屏",
    task: "承接主图认知，给出总体购买理由",
    hint: "延续主图商品身份与风格，画面开阔，作为详情页第一屏",
  },
  {
    key: "m2",
    role: "M2",
    title: "详情·核心利益",
    task: "拆解 1–3 个有依据的核心卖点",
    hint: "一个模块只解决一个决策问题，画面与利益点一一对应",
  },
  {
    key: "m3",
    role: "M3",
    title: "详情·机制材质",
    task: "解释结构、材质或工艺为什么值得选",
    hint: "可用结构分解或细节特写，示意图不能当成实测效果",
  },
  {
    key: "m4",
    role: "M4",
    title: "详情·场景代入",
    task: "展示真实使用方式与适用人群",
    hint: "场景真实、比例正确、商品细节清楚，不用道具误导尺寸或功能",
  },
  {
    key: "m5",
    role: "M5",
    title: "详情·证据规格",
    task: "集中回答信任、规格与选择疑问",
    hint: "只写有依据的证据与规格，条件与适用范围清楚；不编造认证或数据",
  },
];

export const CROSS_MAIN_ROLES: EcomRole[] = [
  {
    key: "hero",
    role: "HERO",
    title: "Hero / main image",
    task: "Make the product instantly recognizable",
    hint: "Accurate product identity, form, packaging and quantity; clean background; no added text or badges on the image",
  },
  {
    key: "benefit",
    role: "BENEFIT",
    title: "Benefit image",
    task: "Translate one core feature into a customer benefit",
    hint: "One buying reason per image; product remains the first visual focus",
  },
  {
    key: "proof",
    role: "PROOF",
    title: "Proof / detail image",
    task: "Build trust with real visible evidence",
    hint: "Material, craft or packaging close-up; only use evidence supplied by the user; never invent certifications or test data",
  },
  {
    key: "scene",
    role: "SCENE",
    title: "Lifestyle / usage image",
    task: "Show the product in a real usage context",
    hint: "Realistic scene and correct scale; no misleading props or fake before/after comparisons",
  },
  {
    key: "spec",
    role: "SPEC",
    title: "Spec / selection image",
    task: "Clarify size, bundle or fit so shoppers can choose",
    hint: "Show actual variants and included items; do not invent prices, discounts or stock claims",
  },
];

export const CROSS_DETAIL_ROLES: EcomRole[] = [
  {
    key: "pdp1",
    role: "PDP1",
    title: "PDP opening",
    task: "Carry the hero recognition into the detail page",
    hint: "Clear product identity and a single value proposition, consistent with the main image style",
  },
  {
    key: "pdp2",
    role: "PDP2",
    title: "PDP benefits",
    task: "Explain up to three evidence-backed benefits",
    hint: "One module solves one decision question; visual and copy stay aligned",
  },
  {
    key: "pdp3",
    role: "PDP3",
    title: "PDP mechanism",
    task: "Explain material, construction or working principle",
    hint: "Diagram or close-up is allowed, but never present it as measured performance",
  },
  {
    key: "pdp4",
    role: "PDP4",
    title: "PDP lifestyle",
    task: "Show real usage, fit and target user context",
    hint: "Localized scene, correct scale and visible product details; no fabricated reviews",
  },
  {
    key: "pdp5",
    role: "PDP5",
    title: "PDP proof and specs",
    task: "Answer trust, specification and selection questions",
    hint: "Only verified evidence and specs; include conditions when relevant; no invented certifications or numbers",
  },
];

const PLATFORMS: EcommercePlatform[] = [
  {
    id: "taobao",
    label: "淘宝 / 天猫",
    shortLabel: "淘宝天猫",
    group: "domestic",
    language: "zh",
    copyLabel: "淘宝逛逛",
    copyGuide: "偏选购攻略，讲清材质、款式、适用人群与搭配，弱促销、强体验。",
    visual:
      "搜索与推荐场景先识别商品，详情页回答为什么选这款；主图主体清晰、信息层级克制，促销不挤占商品本身",
    playbook:
      "主图：商品身份 → 核心利益 → 证据 → 场景 → 规格/选择；详情页：承接首屏 → 利益 → 证据 → 场景 → 规格 → FAQ。主图、详情、SKU 的规格、数量与赠品必须一致；不照搬同行功效或绝对化宣称。",
    mainAspect: "1:1",
    detailAspect: "3:4",
    mainRoles: DOMESTIC_MAIN_ROLES,
    detailRoles: DOMESTIC_DETAIL_ROLES,
  },
  {
    id: "jd",
    label: "京东",
    shortLabel: "京东",
    group: "domestic",
    language: "zh",
    copyLabel: "京东",
    copyGuide: "理性选购，参数带单位与条件，讲清适配关系、使用限制与售后条件，避免夸张表达。",
    visual:
      "让参数可信、规格易选，降低理性决策成本；画面严谨，型号、套装与适配关系清楚",
    playbook:
      "Hero：真实型号与套装内容；参数图：单位与条件清楚；适配图：尺寸、接口、兼容型号与使用限制；机制图：结构分解但不冒充实测；对比图：同口径系列选择；售后图只写真实承诺。",
    mainAspect: "1:1",
    detailAspect: "3:4",
    mainRoles: DOMESTIC_MAIN_ROLES,
    detailRoles: DOMESTIC_DETAIL_ROLES,
  },
  {
    id: "pdd",
    label: "拼多多",
    shortLabel: "拼多多",
    group: "domestic",
    language: "zh",
    copyLabel: "拼多多",
    copyGuide: "直接讲清买到什么、多少、什么条件下多少钱；语气实在，不造最低价、原价或库存紧张。",
    visual:
      "移动端迅速理解买到什么、件数与到手内容；组合清单清楚，价格条件紧邻价格，信息不堆叠",
    playbook:
      "Hero：主商品、件数、尺寸与不含道具区分清楚；组合图：逐项列到手清单；价格图：币种、数量、单位价格一致，券与门槛紧邻；规格图：实物比例与选项对应，不做低价 SKU 引流高配图。",
    mainAspect: "1:1",
    detailAspect: "3:4",
    mainRoles: DOMESTIC_MAIN_ROLES,
    detailRoles: DOMESTIC_DETAIL_ROLES,
  },
  {
    id: "douyin_shop",
    label: "抖音小店",
    shortLabel: "抖音",
    group: "domestic",
    language: "zh",
    copyLabel: "抖音图文",
    copyGuide: "口语化、强钩子，前两行必须抓人，多用短句与前后对比，结尾引导互动或下单。",
    visual:
      "移动端快速识别，与商品卡、短视频和直播口径一致；竖版构图，主体大，顶部预留标题安全区",
    playbook:
      "图组：商品身份 → 单一利益 → 真实使用 → 到手组合/规格 → 证据；商品卡、详情与直播使用同一 SKU、件数、价格和赠品；效果对比必须有同条件依据。",
    mainAspect: "3:4",
    detailAspect: "3:4",
    mainRoles: DOMESTIC_MAIN_ROLES,
    detailRoles: DOMESTIC_DETAIL_ROLES,
  },
  {
    id: "xiaohongshu",
    label: "小红书",
    shortLabel: "小红书",
    group: "domestic",
    language: "zh",
    copyLabel: "小红书种草",
    copyGuide: "第一人称真实体验，场景化描述，适度使用 emoji，结尾给建议与话题标签。",
    visual:
      "商品图准确解释产品，笔记封面用真实使用语境；场景自然、光线柔和，像真实用户分享而非广告硬照",
    playbook:
      "先区分商品主图、详情模块与笔记封面；场景图展示真实外观、比例、用法与限制；材质细节图配简短说明；不编造亲测、素人评价或站外引流指令。",
    mainAspect: "3:4",
    detailAspect: "3:4",
    mainRoles: DOMESTIC_MAIN_ROLES,
    detailRoles: DOMESTIC_DETAIL_ROLES,
  },
  {
    id: "wechat_store",
    label: "视频号 / 微信小店",
    shortLabel: "微信小店",
    group: "domestic",
    language: "zh",
    copyLabel: "视频号图文",
    copyGuide: "稳重可信，讲清卖点与使用场景，语气克制，避免夸张表达。",
    visual:
      "商品卡与内容承接清楚；封面、商品卡与详情图分开规划，画面简洁有质感，不靠字幕堆满",
    playbook:
      "分开规划视频号封面、商品卡与微信小店详情；详情回答材质、规格、用法、证据与选择；价格、套装、赠品、售后只写可核实条件；不添加加微信或站外购买指引。",
    mainAspect: "3:4",
    detailAspect: "3:4",
    mainRoles: DOMESTIC_MAIN_ROLES,
    detailRoles: DOMESTIC_DETAIL_ROLES,
  },
  {
    id: "kuaishou",
    label: "快手小店",
    shortLabel: "快手",
    group: "domestic",
    language: "zh",
    copyLabel: "快手好物",
    copyGuide: "接地气，像老铁分享，强调实测、耐用与价格优势，语气实在。",
    visual:
      "真实生活实拍风，商品居中清晰，置于居家或使用场景，光线自然，突出性价比与实用性",
    playbook:
      "图组：商品身份 → 实用利益 → 真实使用 → 到手内容 → 证据；强调实测与耐用时必须有依据；不虚构销量、评价或最低价。",
    mainAspect: "3:4",
    detailAspect: "3:4",
    mainRoles: DOMESTIC_MAIN_ROLES,
    detailRoles: DOMESTIC_DETAIL_ROLES,
  },
  {
    id: "moments",
    label: "朋友圈带货",
    shortLabel: "朋友圈",
    group: "domestic",
    language: "zh",
    copyLabel: "朋友圈带货",
    copyGuide: "短、亲切、像朋友推荐，1-3 段即可，带个人使用感受与行动提示。",
    visual:
      "亲切日常风，主体清晰，背景干净，像朋友随手分享的真实照片；商品比例与用途准确",
    playbook:
      "画面以真实使用和商品细节为主，避免促销海报式堆字；不写未确认的价格、赠品或功效；不使用绝对化用语。",
    mainAspect: "1:1",
    detailAspect: "3:4",
    mainRoles: DOMESTIC_MAIN_ROLES,
    detailRoles: DOMESTIC_DETAIL_ROLES,
  },
  {
    id: "amazon",
    label: "Amazon",
    shortLabel: "Amazon",
    group: "crossborder",
    language: "en",
    copyLabel: "Amazon US",
    copyGuide: "Use clear US English, factual benefits, accurate units and specs; no unverifiable claims or review quotes.",
    visual:
      "Search recognition → product understanding → spec comparison → trust; clean studio product imagery with accurate identity and quantity",
    playbook:
      "Hero: accurate product identity, form, packaging and quantity; main image should stay text-free. Benefit: one feature translated into a benefit. Proof: only evidence valid for this SKU/market. How to use: steps, installation or compatibility. Lifestyle/selection: real scale and included items. A+/Brand Story: brand, craft and trust narrative, only if the seller is eligible.",
    mainAspect: "1:1",
    detailAspect: "3:4",
    mainRoles: CROSS_MAIN_ROLES,
    detailRoles: CROSS_DETAIL_ROLES,
  },
  {
    id: "shopify",
    label: "Shopify / 独立站",
    shortLabel: "Shopify",
    group: "crossborder",
    language: "en",
    copyLabel: "Shopify DTC",
    copyGuide: "Clear value proposition, factual product benefits, verified price/specs, and answers to purchase objections; localize rather than translate.",
    visual:
      "First screen: product + one value proposition + verified specs + CTA; coherent page rhythm and mobile-first readability",
    playbook:
      "Hero: product + single value proposition + verified price/specs + CTA. Top benefits: max three evidence-backed reasons. Mechanism/proof: materials, craft and evidence. Variants: actual size/fit/bundle options. FAQ: only real store policies. Mobile: show product first, long explanation in body copy.",
    mainAspect: "1:1",
    detailAspect: "3:4",
    mainRoles: CROSS_MAIN_ROLES,
    detailRoles: CROSS_DETAIL_ROLES,
  },
  {
    id: "tiktok_shop",
    label: "TikTok Shop",
    shortLabel: "TikTok Shop",
    group: "crossborder",
    language: "en",
    copyLabel: "TikTok Shop",
    copyGuide: "Short, local, mobile-first language; accurate units and included items; no China-market promotion copied across.",
    visual:
      "Local mobile shoppers recognize the product quickly; short local-language identity, accurate product form and usage context",
    playbook:
      "Set country/site and category first. Hero: short local-language product identity. Benefits: separate evidence-backed features. Usage/Bundle: local context and actual included items. Units/plug/voltage/size must match the real SKU. Do not reuse China-only prices or claims.",
    mainAspect: "1:1",
    detailAspect: "3:4",
    mainRoles: CROSS_MAIN_ROLES,
    detailRoles: CROSS_DETAIL_ROLES,
  },
  {
    id: "temu",
    label: "Temu",
    shortLabel: "Temu",
    group: "crossborder",
    language: "en",
    copyLabel: "Temu",
    copyGuide: "Mobile clarity on quantity, bundle and size; honest value framing; never invent a lowest price or discount.",
    visual:
      "Mobile-first clarity about what is included, quantity, bundle and size; real product, not decorative props",
    playbook:
      "Hero: real product and actual quantity, distinguish decorative props. Spec/bundle: show size and piece count graphically. Price-driven copy must use actual selling conditions. Color/option images must match the SKU; do not imply a multi-pack that does not exist.",
    mainAspect: "1:1",
    detailAspect: "3:4",
    mainRoles: CROSS_MAIN_ROLES,
    detailRoles: CROSS_DETAIL_ROLES,
  },
  {
    id: "shopee",
    label: "Shopee",
    shortLabel: "Shopee",
    group: "crossborder",
    language: "en",
    copyLabel: "Shopee",
    copyGuide: "Localized mobile copy; clear specs, fit and included items; options must match the actual SKU.",
    visual:
      "Local mobile shoppers understand specs, fit and scene quickly; graphic scale and included items are clear",
    playbook:
      "Confirm the site separately. Hero/specs: product identity, quantity, size and fit shown graphically. Local scenes: adapt to local lifestyle and language without inventing product facts. Selection: options must match the current SKU; translation length must not break mobile typography.",
    mainAspect: "1:1",
    detailAspect: "3:4",
    mainRoles: CROSS_MAIN_ROLES,
    detailRoles: CROSS_DETAIL_ROLES,
  },
  {
    id: "lazada",
    label: "Lazada",
    shortLabel: "Lazada",
    group: "crossborder",
    language: "en",
    copyLabel: "Lazada",
    copyGuide: "Localized mobile copy; factual specs and fit; do not reuse Shopee or other market rules.",
    visual:
      "Local mobile shoppers understand the product, size and usage; clean commercial photography",
    playbook:
      "Confirm the country site separately. Hero: product identity and actual quantity. Specs: size, units and fit. Local scenes: adapt language and lifestyle without changing product facts. Selection: options match the SKU. Verify site-specific category and promo rules.",
    mainAspect: "1:1",
    detailAspect: "3:4",
    mainRoles: CROSS_MAIN_ROLES,
    detailRoles: CROSS_DETAIL_ROLES,
  },
];

const PLATFORM_MAP = new Map(PLATFORMS.map((platform) => [platform.id, platform]));

export function ecommercePlatformById(id: string): EcommercePlatform {
  return PLATFORM_MAP.get(id as EcommercePlatformId) ?? PLATFORMS[0];
}

export function ecommercePlatformGroups(): { group: EcommercePlatformGroup; label: string; platforms: EcommercePlatform[] }[] {
  return [
    { group: "domestic", label: "国内电商", platforms: PLATFORMS.filter((item) => item.group === "domestic") },
    { group: "crossborder", label: "跨境 / 独立站", platforms: PLATFORMS.filter((item) => item.group === "crossborder") },
  ];
}

export function rolesForScope(platform: EcommercePlatform, scope: EcomScope): EcomRole[] {
  if (scope === "main") return platform.mainRoles;
  if (scope === "detail") return platform.detailRoles;
  return [...platform.mainRoles, ...platform.detailRoles];
}

export function scopeLabel(scope: EcomScope): string {
  if (scope === "main") return "主图";
  if (scope === "detail") return "详情页";
  return "主图 + 详情页";
}

export function limitRoles(roles: EcomRole[], limit: number): EcomRole[] {
  const safe = Math.max(1, Math.min(roles.length, Math.round(limit) || roles.length));
  return roles.slice(0, safe);
}

export function aspectForRole(platform: EcommercePlatform, role: EcomRole): string {
  return role.key.startsWith("m") || role.key.startsWith("pdp")
    ? platform.detailAspect
    : platform.mainAspect;
}
