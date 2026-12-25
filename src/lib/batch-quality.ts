export type QualityRunInput = {
  runs?: number;
  succeeded?: number;
  failed?: number;
  points?: number;
  actualCost?: number;
  durationSumSec?: number;
  timedRuns?: number;
};

export type QualityQaInput = {
  deliverables?: number;
  qaPassed?: number;
  qaFailed?: number;
  qaWaved?: number;
  qaPending?: number;
};

export type QualityMetrics = {
  runs: number;
  succeeded: number;
  failed: number;
  finished: number;
  successRate: number;
  points: number;
  actualCost: number;
  avgDurationSec: number;
  timedRuns: number;
  deliverables: number;
  qaPassed: number;
  qaFailed: number;
  qaWaved: number;
  qaPending: number;
  qaJudged: number;
  qaPassRate: number;
};

export type ProductQualityRow = QualityMetrics & {
  productId: number;
  title: string;
};

export type RecipeQualityRow = QualityMetrics & {
  recipeKey: string;
  kind: string;
  label: string;
};

export type ChannelQualityRow = QualityMetrics & {
  channel: string;
  label: string;
};

export type BatchQualityHighlights = {
  costliestProduct: {
    productId: number;
    title: string;
    actualCost: number;
    points: number;
  } | null;
  bestRecipe: {
    key: string;
    recipeKey: string;
    kind: string;
    label: string;
    costPerSuccess: number;
    successRate: number;
    succeeded: number;
    runs: number;
  } | null;
};

const RECIPE_LABELS: Record<string, string> = {
  "products:main_image_suite": "主图套装",
  "products:main_image_shot": "主图单张",
  "products:detail_page": "详情页",
  "products:detail_screen": "详情页单屏",
  "products:graphic_pack": "图文包",
  "products:graphic_page": "图文页",
  "products:batch": "批量编排",
  "products:item_swap": "商品替换",
  "products:person_swap": "人物替换",
  "video:viral_clone_recipe": "爆款复刻",
  "video:viral_clone_plan": "复刻脚本方案",
  "video:viral_clone_keyframes": "复刻关键帧",
  "video:viral_clone_keyframe_shot": "复刻关键帧单镜",
  "video:viral_clone_audio": "复刻配音",
  "video:viral_clone_shot_videos": "复刻分镜视频",
  "video:viral_clone_shot_video": "复刻分镜视频单镜",
  "video:viral_clone_assembly": "复刻成片合成",
};

const KIND_LABELS: Record<string, string> = {
  tool: "工具",
  scenario: "场景",
  wizard: "向导",
  canvas: "画布",
  comic: "漫剧",
  batch: "批量",
  recipe: "配方",
};

function num(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function buildQualityMetrics(
  run: QualityRunInput = {},
  qa: QualityQaInput = {},
): QualityMetrics {
  const runs = num(run.runs);
  const succeeded = num(run.succeeded);
  const failed = num(run.failed);
  const finished = succeeded + failed;
  const timedRuns = num(run.timedRuns);
  const durationSumSec = num(run.durationSumSec);

  const deliverables = num(qa.deliverables);
  const qaPassed = num(qa.qaPassed);
  const qaFailed = num(qa.qaFailed);
  const qaWaved = num(qa.qaWaved);
  const qaPending = num(qa.qaPending);
  const qaJudged = qaPassed + qaFailed + qaWaved;

  return {
    runs,
    succeeded,
    failed,
    finished,
    successRate: round6(finished > 0 ? succeeded / finished : 0),
    points: Math.round(num(run.points)),
    actualCost: round6(num(run.actualCost)),
    avgDurationSec: round1(timedRuns > 0 ? durationSumSec / timedRuns : 0),
    timedRuns,
    deliverables,
    qaPassed,
    qaFailed,
    qaWaved,
    qaPending,
    qaJudged,
    qaPassRate: round6(qaJudged > 0 ? (qaPassed + qaWaved) / qaJudged : 0),
  };
}

export function kindLabel(kind: string): string {
  const clean = kind.trim();
  return KIND_LABELS[clean] ?? (clean || "未知入口");
}

export function recipeDimensionKey(recipeKey: string, kind: string): string {
  const clean = recipeKey.trim();
  return clean || `kind:${kind.trim() || "unknown"}`;
}

export function recipeLabel(key: string): string {
  if (key.startsWith("kind:")) return `${kindLabel(key.slice(5))}（未绑定配方）`;
  return RECIPE_LABELS[key] ?? key;
}

export function channelLabel(channel: string, labels: Record<string, string> = {}): string {
  const clean = channel.trim();
  if (!clean) return "未绑定渠道";
  return labels[clean] ?? clean;
}

export function pickCostliestProduct(
  rows: ProductQualityRow[],
): BatchQualityHighlights["costliestProduct"] {
  const ranked = [...rows].sort(
    (a, b) =>
      b.actualCost - a.actualCost ||
      b.points - a.points ||
      b.runs - a.runs ||
      a.productId - b.productId,
  );
  const top = ranked[0];
  return top
    ? {
        productId: top.productId,
        title: top.title,
        actualCost: top.actualCost,
        points: top.points,
      }
    : null;
}

export function pickBestRecipe(rows: RecipeQualityRow[]): BatchQualityHighlights["bestRecipe"] {
  const candidates = rows
    .filter((row) => row.succeeded > 0)
    .map((row) => ({
      key: row.recipeKey || `kind:${row.kind}`,
      recipeKey: row.recipeKey,
      kind: row.kind,
      label: row.label,
      costPerSuccess: round6(row.actualCost / row.succeeded),
      successRate: row.successRate,
      succeeded: row.succeeded,
      runs: row.runs,
    }))
    .sort(
      (a, b) =>
        a.costPerSuccess - b.costPerSuccess ||
        b.successRate - a.successRate ||
        b.succeeded - a.succeeded ||
        a.label.localeCompare(b.label, "zh-CN"),
    );
  return candidates[0] ?? null;
}
