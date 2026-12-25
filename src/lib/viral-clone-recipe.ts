import type { ChannelSpec } from "@/lib/channel-specs";
import type { TtsProviderOption } from "@/lib/viral-clone-audio";
import type { ViralCloneProductOption } from "@/lib/viral-clone-plan";
import type {
  VideoQaFirstPass,
  VideoQaHumanReview,
  VideoQaShot,
} from "@/lib/video-qa";

export const VIRAL_CLONE_RECIPE = "video:viral_clone_recipe";
export const VIRAL_CLONE_RECIPE_VERSION = "1";

export const RECIPE_STAGE_KEYS = [
  "ingest",
  "understand",
  "plan",
  "keyframes",
  "videos",
  "audio",
  "assemble",
  "qa",
] as const;

export type RecipeStageKey = (typeof RECIPE_STAGE_KEYS)[number];

export type RecipeStageStatus = "pending" | "blocked" | "ready" | "running" | "done" | "failed";

export type RecipeAction =
  | "understand"
  | "plan"
  | "keyframes"
  | "videos"
  | "audio"
  | "assemble"
  | "qa"
  | "review"
  | "confirm"
  | "return"
  | "refresh";

export const RECIPE_CHECKPOINT_KEYS = ["plan", "keyframes", "final"] as const;

export type RecipeCheckpointKey = (typeof RECIPE_CHECKPOINT_KEYS)[number];

export type RecipeCheckpointStatus = "pending" | "ready" | "confirmed" | "returned";

export type RecipeCheckpoint = {
  key: RecipeCheckpointKey;
  label: string;
  description: string;
  status: RecipeCheckpointStatus;
  detail: string;
  at: string | null;
  target: RecipeStageKey | "";
  note: string;
};

export type RecipePlanSummary = {
  run_id: number | null;
  product_id: number | null;
  shots: RecipeStoryboardRow[];
};

export type RecipeKeyframeCandidate = {
  task_id: number;
  url: string;
  state: string;
};

export type RecipeKeyframeShot = {
  index: number;
  status: string;
  keyframe_url: string;
  selected_task_id: number | null;
  stale: boolean;
  candidates: RecipeKeyframeCandidate[];
};

export type RecipeKeyframeSummary = {
  run_id: number | null;
  shots: RecipeKeyframeShot[];
};

export type RecipeFinalSummary = {
  video_url: string;
  cover_url: string;
  duration_sec: number;
  width: number;
  height: number;
  stale: boolean;
  assembled_at: string | null;
};

export type RecipeStage = {
  key: RecipeStageKey;
  label: string;
  status: RecipeStageStatus;
  detail: string;
  blockers: string[];
  action: RecipeAction | "";
  paid: boolean;
};

export type RecipeProviderOption = {
  id: number;
  provider: string;
  name: string;
  model: string;
};

export type RecipeStoryboardRow = {
  index: number;
  start: number;
  end: number;
  shot_size: string;
  role: string;
  visual: string;
  script: string;
  text_overlay: string;
  selling_points: string[];
  keep: boolean;
};

export type RecipeQaCheck = {
  key: string;
  label: string;
  passed: boolean;
  detail: string;
};

export type RecipeQaView = {
  deliverable_id: number | null;
  qa_status: "pending" | "passed" | "failed" | "waived";
  passed: boolean;
  vision: boolean;
  checks: RecipeQaCheck[];
  shots: VideoQaShot[];
  human: VideoQaHumanReview | null;
  first_review: VideoQaHumanReview | null;
  first_pass: VideoQaFirstPass | null;
  channel: string;
  channel_label: string;
  storyboard: RecipeStoryboardRow[];
  storyboard_md: string;
  storyboard_csv: string;
  video_url: string;
  cover_url: string;
  duration_sec: number;
  updated_at: string | null;
};

export type ViralCloneRecipeView = {
  task_id: number;
  run_id: number | null;
  status: "draft" | "running" | "succeeded" | "failed";
  error: string;
  source_url: string;
  platform: string;
  insight_status: string;
  product_id: number | null;
  product_title: string;
  product_options: ViralCloneProductOption[];
  shot_count: number;
  keyframe_ready_count: number;
  video_ready_count: number;
  audio_ready_count: number;
  video_providers: RecipeProviderOption[];
  tts_providers: TtsProviderOption[];
  channel: string;
  channel_label: string;
  channels: ChannelSpec[];
  stages: RecipeStage[];
  next_action: RecipeAction | "";
  blockers: string[];
  checkpoints: RecipeCheckpoint[];
  next_checkpoint: RecipeCheckpointKey | "";
  plan: RecipePlanSummary | null;
  keyframes: RecipeKeyframeSummary | null;
  final: RecipeFinalSummary | null;
  qa: RecipeQaView | null;
  updated_at: string | null;
};

export const RECIPE_STAGE_LABELS: Record<RecipeStageKey, string> = {
  ingest: "爆款解析",
  understand: "分镜理解",
  plan: "改写方案",
  keyframes: "关键帧",
  videos: "逐镜视频",
  audio: "配音字幕",
  assemble: "成片组装",
  qa: "质检交付",
};

export function recipeStageLabel(key: RecipeStageKey): string {
  return RECIPE_STAGE_LABELS[key];
}

export function recipeStageStatusLabel(status: RecipeStageStatus): string {
  if (status === "running") return "进行中";
  if (status === "done") return "已完成";
  if (status === "ready") return "可执行";
  if (status === "blocked") return "受阻";
  if (status === "failed") return "失败";
  return "待开始";
}

export function recipeActionLabel(action: RecipeAction | ""): string {
  if (action === "understand") return "理解原片";
  if (action === "plan") return "自动改写";
  if (action === "keyframes") return "生成关键帧";
  if (action === "videos") return "生成逐镜视频";
  if (action === "audio") return "生成配音字幕";
  if (action === "assemble") return "合成成片";
  if (action === "qa") return "质检并出交付";
  if (action === "review") return "人工复核";
  if (action === "confirm") return "确认检查点";
  if (action === "return") return "退回单步";
  if (action === "refresh") return "刷新状态";
  return "";
}

export const RECIPE_CHECKPOINT_LABELS: Record<RecipeCheckpointKey, string> = {
  plan: "分镜确认",
  keyframes: "关键帧挑选",
  final: "成片确认",
};

export const RECIPE_CHECKPOINT_DESCRIPTIONS: Record<RecipeCheckpointKey, string> = {
  plan: "确认逐镜脚本、画面与卖点映射；未确认前不提交关键帧和配音，便于先修改再花钱。",
  keyframes: "逐镜挑选最终关键帧，可单镜重做；未确认前不提交图生视频。",
  final: "确认成片画面、字幕与节奏；确认后才会质检出交付，退回可重合成或重做单镜。",
};

export function recipeCheckpointLabel(key: RecipeCheckpointKey): string {
  return RECIPE_CHECKPOINT_LABELS[key];
}

export function recipeCheckpointStatusLabel(status: RecipeCheckpointStatus): string {
  if (status === "ready") return "待确认";
  if (status === "confirmed") return "已确认";
  if (status === "returned") return "已退回";
  return "未开始";
}

function mdCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

function csvCell(value: string): string {
  const clean = value.replace(/\r?\n/g, " ").trim();
  return /[",]/.test(clean) ? `"${clean.replace(/"/g, '""')}"` : clean;
}

export function buildStoryboardMarkdown(
  rows: RecipeStoryboardRow[],
  meta: { task_id: number; source_url: string; product_title: string },
): string {
  const head =
    `# 爆款复刻分镜表（任务 ${meta.task_id}）\n\n` +
    `- 原片：${meta.source_url}\n` +
    `- 商品：${meta.product_title || "未绑定"}\n` +
    `- Recipe：${VIRAL_CLONE_RECIPE} v${VIRAL_CLONE_RECIPE_VERSION}\n\n` +
    "| 镜号 | 时间 | 景别 | 角色 | 画面 | 口播/字幕 | 花字 | 卖点 |\n" +
    "| --- | --- | --- | --- | --- | --- | --- | --- |\n";
  const body = rows
    .map(
      (row) =>
        `| ${row.index} | ${row.start.toFixed(1)}–${row.end.toFixed(1)}s | ${mdCell(
          row.shot_size || "—",
        )} | ${mdCell(row.role || "—")} | ${mdCell(row.visual || "—")} | ${mdCell(
          row.script || "—",
        )} | ${mdCell(row.text_overlay || "—")} | ${mdCell(
          row.selling_points.join("、") || "—",
        )} |`,
    )
    .join("\n");
  return `${head}${body}\n`;
}

export function buildStoryboardCsv(rows: RecipeStoryboardRow[]): string {
  const head = ["镜号", "开始秒", "结束秒", "景别", "角色", "画面", "口播/字幕", "花字", "卖点", "保留结构"];
  const body = rows.map((row) =>
    [
      String(row.index),
      row.start.toFixed(1),
      row.end.toFixed(1),
      row.shot_size,
      row.role,
      row.visual,
      row.script,
      row.text_overlay,
      row.selling_points.join("、"),
      row.keep ? "是" : "否",
    ]
      .map(csvCell)
      .join(","),
  );
  return [head.join(","), ...body].join("\n");
}
