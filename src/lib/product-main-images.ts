import type { ImageQaReport } from "@/lib/image-qa";
import type { EcomPlanningTrace } from "@/lib/ecommerce-visual";

export const MAIN_IMAGE_ASPECTS = ["1:1", "3:4", "16:9"] as const;

export type MainImageAspect = (typeof MAIN_IMAGE_ASPECTS)[number];

export const MAIN_IMAGE_MIN_SHOTS = 5;
export const MAIN_IMAGE_MAX_SHOTS = 9;

export const ASPECT_SPECS: Record<MainImageAspect, { width: number; height: number }> = {
  "1:1": { width: 1200, height: 1200 },
  "3:4": { width: 1200, height: 1600 },
  "16:9": { width: 1920, height: 1080 },
};

export function normalizeAspect(value: unknown): MainImageAspect {
  return value === "3:4" || value === "16:9" ? value : "1:1";
}

export function normalizeShotCount(value: unknown): number {
  const number = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(number)) return MAIN_IMAGE_MIN_SHOTS;
  return Math.min(MAIN_IMAGE_MAX_SHOTS, Math.max(MAIN_IMAGE_MIN_SHOTS, Math.trunc(number)));
}

/** 首图沿用平台主图比例，5 张内保证覆盖 1:1 / 3:4 / 16:9。 */
export function aspectSequence(first: MainImageAspect, count: number): MainImageAspect[] {
  const rest = MAIN_IMAGE_ASPECTS.filter((aspect) => aspect !== first);
  const sequence: MainImageAspect[] = [first, ...rest, first, first];
  while (sequence.length < count) sequence.push(MAIN_IMAGE_ASPECTS[sequence.length % 3]);
  return sequence.slice(0, Math.max(0, count));
}

export type MainImageScreen = {
  status: "passed" | "warn" | "skipped" | "failed";
  score: number | null;
  note: string;
  checked_at: number;
};

export type MainImageCrop = {
  ratio: MainImageAspect;
  url: string;
  width: number;
  height: number;
};

export type MainImageCandidate = {
  task_id: number;
  url: string;
  state: string;
  at: number;
};

export type MainImageGenerationTrace = {
  task_id: number;
  state: string;
  provider: string;
  api_config_id: number | null;
  api_config_name: string;
  api_vendor: string;
  protocol: string;
  model: string;
  prompt: string;
  negative_prompt: string;
  reference_urls: string[];
  options: Record<string, unknown>;
};

export type MainImageShotStatus =
  | "pending"
  | "generating"
  | "succeeded"
  | "failed"
  | "cropped";

export type MainImageShot = {
  key: string;
  index: number;
  role: string;
  title: string;
  task: string;
  prompt: string;
  negative_prompt: string;
  aspect_ratio: MainImageAspect;
  width: number;
  height: number;
  status: MainImageShotStatus;
  task_id: number | null;
  generation_trace?: MainImageGenerationTrace | null;
  asset_url: string;
  error: string;
  screen: MainImageScreen | null;
  crops: MainImageCrop[];
  candidates: MainImageCandidate[];
  qa: ImageQaReport | null;
};

export type MainImageSuite = {
  run_id: number;
  product_id: number;
  platform: string;
  platform_label: string;
  mode: "skill" | "fallback";
  notice: string;
  style_lock: string;
  product_name: string;
  shot_count: number;
  points_per_shot: number;
  reference_urls: string[];
  planning_trace?: EcomPlanningTrace;
  shots: MainImageShot[];
  create_time: number;
};

/** 与镜头目标画幅一致的裁切图优先作为交付资产，未裁切时回退供应商原图。 */
export function deliveryCropFor(
  shot: Pick<MainImageShot, "aspect_ratio" | "crops">,
): MainImageCrop | null {
  return shot.crops.find((crop) => crop.ratio === shot.aspect_ratio) ?? null;
}

export function deliveryUrlFor(
  shot: Pick<MainImageShot, "asset_url" | "aspect_ratio" | "crops">,
): string {
  return deliveryCropFor(shot)?.url || shot.asset_url;
}

export type MainImagePlanInput = {
  platform?: string;
  shot_count?: number;
  style_note?: string;
  requirement?: string;
  text_mode?: "blank" | "model";
};

export function shotPromptForAspect(prompt: string, aspect: MainImageAspect): string {
  const spec = ASPECT_SPECS[aspect];
  const line = `画幅 ${aspect}（${spec.width}×${spec.height}），主体清晰、细节完整，商业摄影质感。`;
  const trimmed = prompt
    .split("\n")
    .map((item) => item.trim())
    .filter((item) => item && !/^画幅\s*\d+:\d+/.test(item));
  trimmed.push(line);
  return trimmed.join("\n");
}

export function variantPromptForShot(prompt: string, round: number): string {
  return [
    prompt,
    `补充构图（第 ${round} 张变体）：保持同一商品款式、颜色、材质与包装完全一致，只调整拍摄角度或景别，不新增未确认的配件、赠品与文字。`,
  ].join("\n");
}

export function shotStatusLabel(status: string): string {
  if (status === "generating") return "生成中";
  if (status === "succeeded") return "已生成";
  if (status === "cropped") return "已裁切";
  if (status === "failed") return "生成失败";
  return "待生成";
}

export function screenStatusLabel(screen: MainImageScreen | null): string {
  if (!screen) return "未检查";
  if (screen.status === "passed") return "一致性通过";
  if (screen.status === "warn") return "需人工复核";
  if (screen.status === "skipped") return "未配置视觉模型";
  return "检查失败";
}
