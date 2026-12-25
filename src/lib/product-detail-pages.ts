import type { EcomPlan, EcomPlanItem } from "@/lib/ecommerce-visual";
import type { ImageQaReport } from "@/lib/image-qa";

export const DETAIL_WIDTHS = [750, 1242] as const;

export type DetailWidth = (typeof DETAIL_WIDTHS)[number];

export const DETAIL_MIN_SCREENS = 6;
export const DETAIL_MAX_SCREENS = 10;
export const DETAIL_DEFAULT_SCREENS = 8;

export const DETAIL_SCREEN_ASPECT = "3:4";
export const DETAIL_SCREEN_SPEC = { width: 1200, height: 1600 } as const;

export type DetailScreenKind =
  | "hero"
  | "benefit"
  | "mechanism"
  | "scene"
  | "proof"
  | "spec"
  | "notice"
  | "usage"
  | "closing"
  | "extra";

export type DetailScreenStatus = "pending" | "generating" | "succeeded" | "failed" | "ready";

export type DetailScreenRow = { label: string; value: string };

export type DetailCandidate = {
  task_id: number;
  url: string;
  state: string;
  at: number;
};

export type DetailScreen = {
  key: string;
  index: number;
  kind: DetailScreenKind;
  role: string;
  title: string;
  headline: string;
  bullets: string[];
  rows: DetailScreenRow[];
  note: string;
  prompt: string;
  negative_prompt: string;
  aspect_ratio: typeof DETAIL_SCREEN_ASPECT;
  width: number;
  height: number;
  status: DetailScreenStatus;
  task_id: number | null;
  asset_url: string;
  error: string;
  candidates: DetailCandidate[];
  qa: ImageQaReport | null;
};

export type DetailSlice = {
  index: number;
  kind: DetailScreenKind;
  url: string;
  width: number;
  height: number;
};

export type DetailRender = {
  width: DetailWidth;
  url: string;
  height: number;
  slices: DetailSlice[];
  rendered_at: number;
};

export type DetailPage = {
  run_id: number;
  product_id: number;
  platform: string;
  platform_label: string;
  mode: "skill" | "fallback";
  notice: string;
  style_lock: string;
  product_name: string;
  screen_count: number;
  points_per_image: number;
  reference_urls: string[];
  screens: DetailScreen[];
  renders: DetailRender[];
  create_time: number;
};

export type DetailPlanInput = {
  platform?: string;
  screen_count?: number;
  style_note?: string;
  requirement?: string;
  text_mode?: "blank" | "model";
};

export type DetailProductInput = {
  title: string;
  category: string;
  brand: string;
  price_band: string;
  selling_points: string[];
  audience: string;
  scenes: string[];
  compliance_note: string;
};

export const DETAIL_KIND_LABELS: Record<DetailScreenKind, string> = {
  hero: "承接首屏",
  benefit: "核心利益",
  mechanism: "机制材质",
  scene: "场景代入",
  proof: "证据规格",
  spec: "规格参数",
  notice: "购买须知",
  usage: "适用场景",
  closing: "收尾引导",
  extra: "补充说明",
};

export const DETAIL_IMAGE_KINDS: DetailScreenKind[] = ["hero", "benefit", "mechanism", "scene", "proof"];

export function normalizeDetailWidth(value: unknown): DetailWidth {
  const number = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  return number === 1242 ? 1242 : 750;
}

export function normalizeScreenCount(value: unknown): number {
  const number = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(number)) return DETAIL_DEFAULT_SCREENS;
  return Math.min(DETAIL_MAX_SCREENS, Math.max(DETAIL_MIN_SCREENS, Math.trunc(number)));
}

export function isDetailImageScreen(screen: Pick<DetailScreen, "kind">): boolean {
  return DETAIL_IMAGE_KINDS.includes(screen.kind);
}

export function detailScreenStatusLabel(status: string): string {
  if (status === "generating") return "生成中";
  if (status === "succeeded") return "已生成";
  if (status === "failed") return "生成失败";
  if (status === "ready") return "模板生成";
  return "待生成";
}

export function detailScreenPromptFor(prompt: string): string {
  const lines = prompt
    .split("\n")
    .map((item) => item.trim())
    .filter((item) => item && !/^画幅\s*\d+:\d+/.test(item));
  lines.push("画幅 3:4（1200×1600），详情页竖版构图，商品主体完整，画面下方预留文字安全区。");
  return lines.join("\n");
}

function cleanList(values: string[], limit: number): string[] {
  return values.map((value) => value.trim()).filter(Boolean).slice(0, limit);
}

function clampText(value: string, maxLength: number): string {
  const trimmed = value.trim();
  return trimmed.length > maxLength ? `${trimmed.slice(0, maxLength - 1)}…` : trimmed;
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

function imageScreen(
  kind: DetailScreenKind,
  item: EcomPlanItem,
  overlay: { headline: string; bullets: string[]; note: string },
): DetailScreen {
  return {
    key: `${kind}:${item.id}`,
    index: 0,
    kind,
    role: item.role,
    title: item.title,
    headline: clampText(overlay.headline, 40),
    bullets: cleanList(overlay.bullets, 3).map((value) => clampText(value, 60)),
    rows: [],
    note: clampText(publicNote(overlay.note), 120),
    prompt: detailScreenPromptFor(item.prompt),
    negative_prompt: item.negativePrompt,
    aspect_ratio: DETAIL_SCREEN_ASPECT,
    width: DETAIL_SCREEN_SPEC.width,
    height: DETAIL_SCREEN_SPEC.height,
    status: "pending",
    task_id: null,
    asset_url: "",
    error: "",
    candidates: [],
    qa: null,
  };
}

function textScreen(
  kind: DetailScreenKind,
  title: string,
  headline: string,
  options: { bullets?: string[]; rows?: DetailScreenRow[]; note?: string } = {},
): DetailScreen {
  return {
    key: kind,
    index: 0,
    kind,
    role: "TEXT",
    title,
    headline: clampText(headline, 40),
    bullets: cleanList(options.bullets ?? [], 5).map((value) => clampText(value, 60)),
    rows: (options.rows ?? []).slice(0, 6),
    note: clampText(options.note ?? "", 120),
    prompt: "",
    negative_prompt: "",
    aspect_ratio: DETAIL_SCREEN_ASPECT,
    width: DETAIL_SCREEN_SPEC.width,
    height: DETAIL_SCREEN_SPEC.height,
    status: "ready",
    task_id: null,
    asset_url: "",
    error: "",
    candidates: [],
    qa: null,
  };
}

function specRows(product: DetailProductInput): DetailScreenRow[] {
  const rows: DetailScreenRow[] = [
    { label: "品类", value: product.category },
    { label: "品牌", value: product.brand },
    { label: "价格区间", value: product.price_band },
    { label: "适用人群", value: product.audience },
    { label: "适用场景", value: product.scenes.join("、") },
    { label: "卖点", value: product.selling_points.join("；") },
  ];
  return rows.filter((row) => row.value.trim());
}

/**
 * 详情页固定由 5 张图片屏 + 3–5 个模板文字屏组成，6–10 屏可选。
 * 文字屏全部来自商品档案与通用规则，不调用模型，保证文字可核对。
 */
export function buildDetailScreens(
  plan: EcomPlan,
  product: DetailProductInput,
  count: number,
): DetailScreen[] {
  const items = plan.items.filter((item) => item.prompt.trim());
  if (!items.length) {
    throw Object.assign(new Error("方案没有可用的画面提示词"), { status: 400 });
  }
  const total = normalizeScreenCount(count);
  const [heroItem, benefitItem, mechanismItem, sceneItem, proofItem] = [0, 1, 2, 3, 4].map((index) =>
    itemAt(items, index),
  );
  const points = product.selling_points;
  const audienceLine = product.audience ? `适合${product.audience}` : "";

  const hero = imageScreen("hero", heroItem, {
    headline: heroItem.copy.headline || product.title,
    bullets: cleanList([...heroItem.copy.subs, ...points], 2),
    note: publicNote(heroItem.copy.note) || audienceLine,
  });
  const benefitHeadline = benefitItem.copy.headline || points[0] || product.title;
  const benefitPoints =
    points.length && benefitHeadline === points[0] ? points.slice(1, 4) : points.slice(0, 3);
  const benefit = imageScreen("benefit", benefitItem, {
    headline: benefitHeadline,
    bullets: benefitPoints.length ? benefitPoints : benefitItem.copy.subs,
    note: benefitItem.copy.note,
  });
  const mechanism = imageScreen("mechanism", mechanismItem, {
    headline: mechanismItem.copy.headline,
    bullets: mechanismItem.copy.subs,
    note: mechanismItem.copy.note,
  });
  const scene = imageScreen("scene", sceneItem, {
    headline: sceneItem.copy.headline,
    bullets: product.scenes.length ? product.scenes : sceneItem.copy.subs,
    note: publicNote(sceneItem.copy.note) || audienceLine,
  });
  const proof = imageScreen("proof", proofItem, {
    headline: proofItem.copy.headline,
    bullets: proofItem.copy.subs,
    note: proofItem.copy.note,
  });

  const rows = specRows(product);
  const spec = textScreen("spec", "规格与参数", "规格与选择", {
    rows,
    bullets: rows.length ? [] : ["商品档案未提供规格信息，请补充后重新渲染。"],
    note: rows.length ? "以上信息来自商品档案，未确认的价格、赠品与库存不出现在详情页。" : "",
  });

  const noticeBullets = [
    "商品效果以实物与页面说明为准，图片用于展示商品外观与使用方式。",
    "未在商品档案中确认的价格、赠品、折扣与库存信息不出现在详情页。",
    product.compliance_note,
    "售后与物流以平台规则及商家说明为准。",
  ].filter(Boolean);
  const notice = textScreen("notice", "购买须知", "购买前请确认", {
    bullets: noticeBullets,
    note: "如有疑问，请先咨询客服再下单。",
  });

  const usage = textScreen("usage", "适用场景", "这些场景更适合", {
    bullets: product.scenes.length ? product.scenes : sceneItem.copy.subs,
    note: "场景图片仅作使用方式示意，实际效果以实物为准。",
  });

  const closing = textScreen("closing", "收尾引导", `选择 ${product.title}`, {
    bullets: cleanList([audienceLine, ...product.scenes.slice(0, 2), ...points.slice(0, 1)], 3),
    note: "更多规格与细节请咨询客服。",
  });

  const extra = textScreen("extra", "补充说明", "更多信息", {
    bullets: cleanList([...points.slice(3, 6), ...benefitItem.copy.subs.slice(2)], 3),
    note: "更多细节以商品实物与页面说明为准。",
  });

  const ordered: DetailScreen[] = [hero, benefit, mechanism, scene, proof, spec];
  if (total >= 9) ordered.push(usage);
  if (total >= 7) ordered.push(notice);
  if (total >= 8) ordered.push(closing);
  if (total >= 10) ordered.push(extra);

  return ordered.slice(0, total).map((screen, index) => ({ ...screen, index }));
}

function charUnits(char: string): number {
  return /[\x20-\x7e]/.test(char) ? 0.55 : 1;
}

/** 按视觉宽度折行，CJK 记 1 个单位，ASCII 记 0.55；超出时追加省略号。 */
export function wrapDetailText(text: string, maxUnits: number, maxLines = 2): string[] {
  const value = text.trim();
  if (!value || maxUnits <= 0) return [];
  const lines: string[] = [];
  let current = "";
  let units = 0;
  for (const char of value) {
    const width = charUnits(char);
    if (units + width > maxUnits) {
      lines.push(current);
      current = "";
      units = 0;
      if (lines.length === maxLines) break;
    }
    current += char;
    units += width;
  }
  if (lines.length < maxLines && current) lines.push(current);
  if (lines.length === maxLines) {
    const consumed = lines.join("").length;
    if (consumed < value.length) {
      const last = lines[maxLines - 1] ?? "";
      lines[maxLines - 1] = last.length > 1 ? `${last.slice(0, -1)}…` : "…";
    }
  }
  return lines;
}
