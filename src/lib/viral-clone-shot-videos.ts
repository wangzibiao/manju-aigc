export const VIRAL_CLONE_SHOT_VIDEO_RECIPE = "video:viral_clone_shot_videos";
export const VIRAL_CLONE_SHOT_VIDEO_TASK_RECIPE = "video:viral_clone_shot_video";
export const VIRAL_CLONE_SHOT_VIDEO_VERSION = "1";
export const SHOT_VIDEO_SECONDS = 5;

export type ShotVideoStatus = "pending" | "generating" | "succeeded" | "failed";

export type ShotVideoShot = {
  index: number;
  start: number;
  end: number;
  shot_size: string;
  role: string;
  visual: string;
  script: string;
  text_overlay: string;
  prompt: string;
  keyframe_url: string;
  keyframe_ready: boolean;
  status: ShotVideoStatus;
  task_id: number | null;
  video_url: string;
  provider: string;
  error: string;
  at: number;
  stale: boolean;
};

export type ViralCloneShotVideoView = {
  task_id: number;
  plan_run_id: number;
  keyframe_run_id: number | null;
  video_run_id: number | null;
  product_title: string;
  points_per_video: number;
  duration_seconds: number;
  provider: string;
  shots: ShotVideoShot[];
  ready_count: number;
  generating_count: number;
  failed_count: number;
  updated_at: string | null;
};

export function shotVideoStatusLabel(status: ShotVideoStatus): string {
  if (status === "generating") return "生成中";
  if (status === "succeeded") return "可预览";
  if (status === "failed") return "生成失败";
  return "待生成";
}

export type ShotVideoSnapshot = {
  index: number;
  start: number;
  end: number;
  shot_size: string;
  role: string;
  visual: string;
  script: string;
  text_overlay: string;
};

export function shotVideoSnapshot(shot: ShotVideoSnapshot): ShotVideoSnapshot {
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

type PromptShot = {
  index: number;
  start: number;
  end: number;
  shot_size: string;
  role: string;
  visual: string;
  script: string;
};

export function buildShotVideoPrompt(input: {
  shot: PromptShot;
  productTitle: string;
  sellingPoints: string[];
}): string {
  const { shot, productTitle, sellingPoints } = input;
  const camera =
    shot.role === "hook"
      ? "开场快速推近，抓住注意力后稳定在商品主体"
      : shot.role === "demo"
        ? "跟随关键动作平移或轻微手持，完整展示使用过程"
        : shot.role === "cta"
          ? "缓慢推近商品并停留，收束画面"
          : "稳定机位缓慢推近，保持商品主体清晰";
  const lines = [
    `竖屏 9:16 商业短视频，第 ${shot.index} 镜，时长 ${SHOT_VIDEO_SECONDS} 秒。`,
    "以给定首帧参考图作为视频第 0 秒画面，商品款式、颜色、材质、结构、数量、Logo 与包装必须与参考图完全一致，不得改变或新增配件。",
    `景别：${shot.shot_size || "中景"}；镜头角色：${shot.role || "展示"}；原片对应 ${shot.start.toFixed(1)}–${shot.end.toFixed(1)} 秒。`,
    `动作与场景：${shot.visual || "展示商品核心卖点"}。`,
    shot.script.trim() ? `口播意图（只作画面动作参考，画面内不要出现文字）：${shot.script}` : "",
    sellingPoints.length ? `本镜卖点：${sellingPoints.join("、")}。` : "",
    `运镜：${camera}；动作自然，商品始终清晰可见。`,
    "单镜头连续拍摄，不要转场、拼屏、分屏；不要字幕、水印、贴纸或额外 Logo；画面文字在后续剪辑阶段叠加。",
    `商品：${productTitle}。`,
  ];
  return lines.filter(Boolean).join("\n");
}
