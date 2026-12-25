import type { ViralClonePlanShot } from "@/lib/viral-clone-plan";

export const VIRAL_CLONE_KEYFRAME_RECIPE = "video:viral_clone_keyframes";
export const VIRAL_CLONE_KEYFRAME_SHOT_RECIPE = "video:viral_clone_keyframe_shot";
export const VIRAL_CLONE_KEYFRAME_VERSION = "1";
export const KEYFRAME_CANDIDATES_PER_SHOT = 2;

export type KeyframeCandidate = {
  task_id: number;
  url: string;
  state: string;
  at: number;
  variant: number;
};

export type KeyframeShotStatus = "pending" | "generating" | "succeeded" | "failed";

export type KeyframeShot = {
  index: number;
  start: number;
  end: number;
  shot_size: string;
  role: string;
  visual: string;
  script: string;
  text_overlay: string;
  prompt: string;
  status: KeyframeShotStatus;
  selected_task_id: number | null;
  keyframe_url: string;
  candidates: KeyframeCandidate[];
  error: string;
  stale: boolean;
};

export type KeyframeProduct = {
  id: number;
  title: string;
  selling_points: string[];
  cover_url: string;
};

export type ViralCloneKeyframeView = {
  task_id: number;
  plan_run_id: number;
  keyframe_run_id: number | null;
  product: KeyframeProduct | null;
  reference_urls: string[];
  points_per_image: number;
  candidates_per_shot: number;
  shots: KeyframeShot[];
  ready_count: number;
  generating_count: number;
  failed_count: number;
  updated_at: string | null;
};

export type KeyframeShotSnapshot = {
  index: number;
  start: number;
  end: number;
  shot_size: string;
  role: string;
  visual: string;
  script: string;
  text_overlay: string;
};

export function keyframeShotSnapshot(shot: ViralClonePlanShot): KeyframeShotSnapshot {
  return {
    index: shot.index,
    start: shot.start,
    end: shot.end,
    shot_size: shot.shot_size,
    role: shot.role,
    visual: shot.visual,
    script: shot.script,
    text_overlay: shot.text_overlay,
  };
}

export function keyframeShotSignature(shot: KeyframeShotSnapshot): string {
  return JSON.stringify([
    shot.index,
    shot.start,
    shot.end,
    shot.shot_size,
    shot.role,
    shot.visual,
    shot.script,
    shot.text_overlay,
  ]);
}

export function keyframeStatusLabel(status: KeyframeShotStatus): string {
  if (status === "generating") return "生成中";
  if (status === "succeeded") return "可选";
  if (status === "failed") return "生成失败";
  return "待生成";
}

export function buildKeyframePrompt(input: {
  shot: ViralClonePlanShot;
  productTitle: string;
  sellingPoints: string[];
  palette?: string;
  variant: number;
}): string {
  const { shot, productTitle, sellingPoints, palette, variant } = input;
  const lines = [
    `竖屏 9:16 短视频分镜关键帧，第 ${shot.index} 镜。`,
    `景别：${shot.shot_size || "中景"}；镜头角色：${shot.role || "展示"}；原片时长 ${shot.start.toFixed(1)}–${shot.end.toFixed(1)} 秒。`,
    `画面内容：${shot.visual || shot.script || "商品展示"}`,
  ];
  if (shot.script.trim()) lines.push(`本镜改写口播（只作画面意图参考，画面内不要出现文字）：${shot.script}`);
  lines.push(
    `商品：${productTitle}。${sellingPoints.length ? `本镜卖点：${sellingPoints.join("、")}。` : ""}`,
    "商品一致性约束：款式、颜色、材质、结构、数量、Logo 与包装必须与参考图完全一致；不得新增未确认的配件、赠品或品牌。",
    palette ? `整体色调参考原片：${palette}，但商品颜色必须准确。` : "",
    "画面要求：真实商业短视频质感，主体清晰、细节完整，构图适合竖屏，光线自然。",
    "只生成一张完整画面，不要拼图、分屏、文字排版、水印或字幕；画面文字在后续剪辑阶段叠加。",
  );
  if (variant === 2) {
    lines.push("构图变体 B：更换机位或景别，保持同一商品与同一场景逻辑，避免与候选 A 重复。");
  } else {
    lines.push("构图变体 A：优先展示商品主体与关键动作，构图稳定，便于后续图生视频。");
  }
  return lines.filter(Boolean).join("\n");
}

export const KEYFRAME_NEGATIVE_PROMPT =
  "低清晰度, 模糊, 畸形, 商品变形, 颜色不一致, 款式改变, 多余配件, 错误文字, 字幕, 水印, 拼图, 分屏, 多主体";
