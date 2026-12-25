import { createHash } from "node:crypto";

import { and, desc, eq, sql } from "drizzle-orm";

import {
  defaultVideoChannel,
  validateChannelMedia,
  type ChannelSpec,
} from "@/lib/channel-specs";
import {
  buildStoryboardCsv,
  buildStoryboardMarkdown,
  RECIPE_CHECKPOINT_DESCRIPTIONS,
  RECIPE_CHECKPOINT_KEYS,
  RECIPE_CHECKPOINT_LABELS,
  recipeStageLabel,
  VIRAL_CLONE_RECIPE,
  VIRAL_CLONE_RECIPE_VERSION,
  type RecipeAction,
  type RecipeCheckpoint,
  type RecipeCheckpointKey,
  type RecipeCheckpointStatus,
  type RecipeFinalSummary,
  type RecipeKeyframeSummary,
  type RecipePlanSummary,
  type RecipeQaCheck,
  type RecipeQaView,
  type RecipeStage,
  type RecipeStageKey,
  type RecipeStoryboardRow,
  type ViralCloneRecipeView,
} from "@/lib/viral-clone-recipe";
import type { ViralCloneAudioView } from "@/lib/viral-clone-audio";
import type { ViralCloneAssemblyView } from "@/lib/viral-clone-assembly";
import type { ViralCloneKeyframeView } from "@/lib/viral-clone-keyframes";
import type { ViralClonePlan, ViralClonePlanView } from "@/lib/viral-clone-plan";
import type { ViralCloneShotVideoView } from "@/lib/viral-clone-shot-videos";
import {
  VIDEO_QA_CHECK_IDS,
  VIDEO_QA_CHECK_LABELS,
  computeFirstPass,
  parseHumanReview,
  parseVideoQaReport,
  withHumanReview,
  type VideoQaFirstPass,
  type VideoQaHumanReview,
} from "@/lib/video-qa";
import { chatCompletion, optionalScene, parseJsonLoose } from "@/server/ai";
import { getReverseTask } from "@/server/creations";
import { getChannelSpec, listChannelSpecs } from "@/server/channel-specs";
import { db } from "@/server/db";
import { deliverables, runs } from "@/server/db/schema";
import { findInsightBySource, InsightError, type InsightRecord } from "@/server/insights";
import { listProducts } from "@/server/products";
import { productImageReferenceUrls } from "@/server/production/media";
import { inspectVideoQa } from "@/server/production/video-qa";
import { buildReverseInsight } from "@/server/reverse-insights";
import { listTtsProviders } from "@/server/tts";
import { listVideoProviders } from "@/server/video";
import {
  AssemblyError,
  assembleViralCloneFilm,
  getViralCloneAssembly,
} from "@/server/viral-clone-assembly";
import {
  AudioError,
  generateViralCloneAudio,
  getViralCloneAudio,
  setViralCloneAudioBgm,
} from "@/server/viral-clone-audio";
import {
  KeyframeError,
  generateViralCloneKeyframes,
  getViralCloneKeyframes,
  refreshViralCloneKeyframes,
  selectViralCloneKeyframe,
} from "@/server/viral-clone-keyframes";
import {
  ClonePlanError,
  getViralClonePlan,
  saveViralClonePlan,
} from "@/server/viral-clone-plan";
import {
  ShotVideoError,
  generateViralCloneShotVideos,
  getViralCloneShotVideos,
  refreshViralCloneShotVideos,
} from "@/server/viral-clone-shot-videos";

const PAID_ACTIONS = new Set<RecipeAction>(["understand", "plan", "keyframes", "videos", "audio"]);
const ACTIVE_ACTIONS = new Set<RecipeAction>([
  "understand",
  "plan",
  "keyframes",
  "videos",
  "audio",
  "assemble",
  "qa",
  "review",
  "confirm",
  "return",
  "refresh",
]);
const RETURN_TARGETS = new Set<RecipeStageKey>(["plan", "keyframes", "videos", "assemble"]);

const activeTasks = new Set<number>();

export class RecipeError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 413 | 422 | 502 | 503 | 504 = 400,
  ) {
    super(message);
    this.name = "RecipeError";
  }
}

export type RecipeActionInput = {
  action?: unknown;
  confirm?: unknown;
  product_id?: unknown;
  provider?: unknown;
  tts_provider?: unknown;
  voice?: unknown;
  bgm_id?: unknown;
  bgm_volume?: unknown;
  checkpoint?: unknown;
  target_stage?: unknown;
  note?: unknown;
  verdict?: unknown;
  failed_shots?: unknown;
  channel?: unknown;
};

type RecipeRun = typeof runs.$inferSelect;
type DeliverableRow = typeof deliverables.$inferSelect;

type StoredCheckpoint = {
  status: "confirmed" | "returned";
  signature: string;
  at: string;
  note: string;
  target: RecipeStageKey | "";
};

type RecipeOutput = {
  task_id: number;
  stage_log: Record<string, { at: string; ok: boolean; message: string }>;
  checkpoints: Partial<Record<RecipeCheckpointKey, StoredCheckpoint>>;
  qa_deliverable_id: number | null;
  channel: string;
  error: string;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function parseCheckpoints(raw: unknown): RecipeOutput["checkpoints"] {
  const source = asRecord(raw);
  const result: RecipeOutput["checkpoints"] = {};
  for (const key of RECIPE_CHECKPOINT_KEYS) {
    const entry = asRecord(source[key]);
    const status = asText(entry.status);
    if (status !== "confirmed" && status !== "returned") continue;
    const target = asText(entry.target) as RecipeStageKey;
    result[key] = {
      status,
      signature: asText(entry.signature),
      at: asText(entry.at),
      note: asText(entry.note),
      target: RETURN_TARGETS.has(target) ? target : "",
    };
  }
  return result;
}

function outputOf(row: RecipeRun | null): RecipeOutput {
  const raw = asRecord(row?.output);
  const logRaw = asRecord(raw.stage_log);
  const stageLog: RecipeOutput["stage_log"] = {};
  for (const [key, value] of Object.entries(logRaw)) {
    const entry = asRecord(value);
    stageLog[key] = {
      at: asText(entry.at),
      ok: entry.ok === true,
      message: asText(entry.message),
    };
  }
  return {
    task_id: Number(raw.task_id) || 0,
    stage_log: stageLog,
    checkpoints: parseCheckpoints(raw.checkpoints),
    qa_deliverable_id: Number(raw.qa_deliverable_id) > 0 ? Number(raw.qa_deliverable_id) : null,
    channel: asText(raw.channel),
    error: asText(raw.error),
  };
}

function shortHash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

function planSignature(view: ViralClonePlanView | null): string {
  if (!view?.run_id) return "";
  return shortHash(
    JSON.stringify({
      product_id: view.plan.product_id,
      shots: view.plan.shots.map((shot) => [
        shot.index,
        shot.script,
        shot.text_overlay,
        shot.selling_points,
        shot.keep,
      ]),
    }),
  );
}

function keyframeSignature(view: ViralCloneKeyframeView | null): string {
  if (!view?.keyframe_run_id) return "";
  return shortHash(
    view.shots.map((shot) => `${shot.index}:${shot.selected_task_id ?? 0}`).join("|"),
  );
}

function finalSignature(view: ViralCloneAssemblyView | null): string {
  return view?.video_url ? shortHash(view.video_url) : "";
}

async function findRecipeRun(userId: number, taskId: number): Promise<RecipeRun | null> {
  const [row] = await db
    .select()
    .from(runs)
    .where(
      and(
        eq(runs.userId, userId),
        eq(runs.recipeKey, VIRAL_CLONE_RECIPE),
        sql`${runs.inputs}->>'task_id' = ${String(taskId)}`,
      ),
    )
    .orderBy(desc(runs.updateTime), desc(runs.id))
    .limit(1);
  return row ?? null;
}

async function ensureRecipeRun(
  userId: number,
  task: { id: number; source_url: string },
): Promise<RecipeRun> {
  const existing = await findRecipeRun(userId, task.id);
  if (existing) return existing;
  const [row] = await db
    .insert(runs)
    .values({
      userId,
      kind: "recipe",
      recipeKey: VIRAL_CLONE_RECIPE,
      recipeVersion: VIRAL_CLONE_RECIPE_VERSION,
      idempotencyKey: `viral-clone-recipe:${task.id}`,
      status: "draft",
      inputs: { task_id: task.id, source_url: task.source_url },
      output: { task_id: task.id, stage_log: {}, qa_deliverable_id: null, error: "" },
      updateTime: new Date(),
    })
    .onConflictDoNothing()
    .returning();
  if (row) return row;
  const fallback = await findRecipeRun(userId, task.id);
  if (!fallback) throw new RecipeError("Recipe 运行记录创建失败", 502);
  return fallback;
}

async function writeRecipeState(
  userId: number,
  runId: number,
  patch: {
    status?: "draft" | "running" | "succeeded" | "failed";
    productId?: number | null;
    inputs?: Record<string, unknown>;
    stage?: RecipeStageKey;
    ok?: boolean;
    message?: string;
    error?: string;
    qaDeliverableId?: number;
    channel?: string;
    checkpoint?: { key: RecipeCheckpointKey; status: StoredCheckpoint["status"]; signature: string; note?: string; target?: RecipeStageKey | "" };
    clearCheckpoints?: RecipeCheckpointKey[];
  },
): Promise<void> {
  const [row] = await db
    .select()
    .from(runs)
    .where(and(eq(runs.id, runId), eq(runs.userId, userId)))
    .limit(1);
  if (!row) return;
  const output = outputOf(row);
  if (patch.stage) {
    output.stage_log[patch.stage] = {
      at: new Date().toISOString(),
      ok: patch.ok === true,
      message: patch.message ?? "",
    };
  }
  if (patch.qaDeliverableId) output.qa_deliverable_id = patch.qaDeliverableId;
  if (patch.channel !== undefined) output.channel = patch.channel;
  if (patch.error !== undefined) output.error = patch.error;
  if (patch.checkpoint) {
    output.checkpoints[patch.checkpoint.key] = {
      status: patch.checkpoint.status,
      signature: patch.checkpoint.signature,
      at: new Date().toISOString(),
      note: patch.checkpoint.note ?? "",
      target: patch.checkpoint.target ?? "",
    };
  }
  for (const key of patch.clearCheckpoints ?? []) delete output.checkpoints[key];
  const set: Partial<typeof runs.$inferInsert> = {
    output,
    updateTime: new Date(),
  };
  if (patch.status) set.status = patch.status;
  if (patch.inputs) set.inputs = { ...asRecord(row.inputs), ...patch.inputs };
  if (patch.productId !== undefined) set.productId = patch.productId;
  await db.update(runs).set(set).where(and(eq(runs.id, runId), eq(runs.userId, userId)));
}

type CheckpointStates = Record<RecipeCheckpointKey, RecipeCheckpointStatus>;

type StageInput = {
  shotCount: number;
  insight: InsightRecord | null;
  planView: ViralClonePlanView | null;
  planError: string;
  productId: number | null;
  keyframes: ViralCloneKeyframeView | null;
  keyframeError: string;
  videos: ViralCloneShotVideoView | null;
  videoError: string;
  audio: ViralCloneAudioView | null;
  audioError: string;
  assembly: ViralCloneAssemblyView | null;
  assemblyError: string;
  qa: RecipeQaView | null;
  checkpoints: CheckpointStates;
};

function stageOf(
  key: RecipeStageKey,
  status: RecipeStage["status"],
  detail: string,
  options: { action?: RecipeAction | ""; paid?: boolean; blockers?: string[] } = {},
): RecipeStage {
  return {
    key,
    label: recipeStageLabel(key),
    status,
    detail,
    blockers: options.blockers ?? [],
    action: options.action ?? "",
    paid: options.paid === true,
  };
}

function buildStages(input: StageInput): RecipeStage[] {
  const shotCount = input.shotCount;
  const planReady = Boolean(input.planView?.run_id) && input.planView?.ready === true;
  const keyframesReady =
    Boolean(input.keyframes) && shotCount > 0 && input.keyframes!.ready_count >= shotCount;
  const videosReady =
    Boolean(input.videos) && shotCount > 0 && input.videos!.ready_count >= shotCount;
  const audioReady = Boolean(input.audio) && shotCount > 0 && input.audio!.ready_count >= shotCount;
  const assembled = Boolean(input.assembly?.video_url) && input.assembly?.status === "succeeded";
  const assemblyFresh = assembled && !input.assembly?.stale;
  const planConfirmed = input.checkpoints.plan === "confirmed";
  const keyframesConfirmed = input.checkpoints.keyframes === "confirmed";
  const finalConfirmed = input.checkpoints.final === "confirmed";
  const qaFresh =
    Boolean(input.qa?.video_url) &&
    Boolean(input.assembly?.video_url) &&
    input.qa!.video_url === input.assembly!.video_url;

  const stages: RecipeStage[] = [];

  stages.push(stageOf("ingest", "done", "爆款链接已入库，可继续理解"));

  if (!input.insight) {
    stages.push(
      stageOf("understand", "ready", "还没有分镜理解，先解析原片", {
        action: "understand",
        paid: true,
      }),
    );
  } else if (input.insight.status === "ready") {
    stages.push(stageOf("understand", "done", `已理解 ${shotCount || "—"} 镜`));
  } else {
    stages.push(
      stageOf("understand", "ready", `理解状态 ${input.insight.status}，可重新运行`, {
        action: "understand",
        paid: true,
      }),
    );
  }

  if (!input.insight) {
    stages.push(
      stageOf("plan", "blocked", "先完成分镜理解", { blockers: ["还没有分镜理解"] }),
    );
  } else if (input.planError) {
    stages.push(stageOf("plan", "blocked", input.planError, { blockers: [input.planError] }));
  } else if (!input.planView?.run_id) {
    stages.push(
      stageOf("plan", "ready", "尚未保存方案；自动改写需先选择商品", {
        action: "plan",
        paid: true,
      }),
    );
  } else if (input.planView.issues.length) {
    stages.push(
      stageOf("plan", "ready", input.planView.issues.join("；"), {
        action: "plan",
        paid: true,
        blockers: input.planView.issues,
      }),
    );
  } else {
    stages.push(
      stageOf("plan", "done", `Run #${input.planView.run_id} · ${shotCount} 镜 · 商品已绑定`, {
        blockers: input.productId ? [] : ["未绑定商品"],
      }),
    );
  }

  if (!planReady) {
    stages.push(stageOf("keyframes", "blocked", "先完成改写方案", { action: "", paid: true, blockers: ["改写方案未就绪"] }));
  } else if (!input.productId) {
    stages.push(
      stageOf("keyframes", "blocked", "先绑定商品", { blockers: ["改写方案未绑定商品"] }),
    );
  } else if (input.keyframeError) {
    stages.push(stageOf("keyframes", "blocked", input.keyframeError, { blockers: [input.keyframeError] }));
  } else if (!planConfirmed && !(input.keyframes && input.keyframes.ready_count >= shotCount)) {
    stages.push(
      stageOf("keyframes", "blocked", "请先确认分镜脚本，再提交关键帧生成", {
        blockers: ["分镜脚本待确认"],
        paid: true,
      }),
    );
  } else if (!input.keyframes?.keyframe_run_id) {
    stages.push(
      stageOf("keyframes", "ready", `尚未生成，每镜 ${input.keyframes?.candidates_per_shot ?? 2} 个候选`, {
        action: "keyframes",
        paid: true,
      }),
    );
  } else if (input.keyframes.generating_count > 0) {
    stages.push(
      stageOf(
        "keyframes",
        "running",
        `${input.keyframes.ready_count}/${shotCount} 就绪 · ${input.keyframes.generating_count} 个生成中`,
      ),
    );
  } else if (input.keyframes.ready_count >= shotCount) {
    stages.push(stageOf("keyframes", "done", `${input.keyframes.ready_count}/${shotCount} 镜已有选定关键帧`));
  } else {
    stages.push(
      stageOf(
        "keyframes",
        "ready",
        `${input.keyframes.ready_count}/${shotCount} 就绪${input.keyframes.failed_count ? ` · ${input.keyframes.failed_count} 个失败` : ""}`,
        { action: "keyframes", paid: true },
      ),
    );
  }

  if (!keyframesReady) {
    stages.push(
      stageOf("videos", "blocked", "关键帧未全部就绪", {
        blockers: ["关键帧未全部就绪"],
        paid: true,
      }),
    );
  } else if (input.videoError) {
    stages.push(stageOf("videos", "blocked", input.videoError, { blockers: [input.videoError] }));
  } else if (!input.videos?.video_run_id) {
    if (!keyframesConfirmed) {
      stages.push(
        stageOf("videos", "blocked", "请先确认关键帧挑选，再提交逐镜视频", {
          blockers: ["关键帧待确认"],
          paid: true,
        }),
      );
    } else {
      stages.push(stageOf("videos", "ready", `尚未生成，每镜 5 秒横转竖 i2v`, { action: "videos", paid: true }));
    }
  } else if (input.videos.generating_count > 0) {
    stages.push(
      stageOf(
        "videos",
        "running",
        `${input.videos.ready_count}/${shotCount} 就绪 · ${input.videos.generating_count} 个生成中`,
      ),
    );
  } else if (input.videos.ready_count >= shotCount) {
    stages.push(stageOf("videos", "done", `${input.videos.ready_count}/${shotCount} 镜视频可预览`));
  } else {
    stages.push(
      stageOf(
        "videos",
        "ready",
        `${input.videos.ready_count}/${shotCount} 就绪${input.videos.failed_count ? ` · ${input.videos.failed_count} 个失败` : ""}`,
        { action: "videos", paid: true },
      ),
    );
  }

  if (!planReady) {
    stages.push(stageOf("audio", "blocked", "先完成改写方案", { blockers: ["改写方案未就绪"], paid: true }));
  } else if (input.audioError) {
    stages.push(stageOf("audio", "blocked", input.audioError, { blockers: [input.audioError] }));
  } else if (!input.audio?.audio_run_id) {
    if (!planConfirmed) {
      stages.push(
        stageOf("audio", "blocked", "请先确认分镜脚本，再提交配音", {
          blockers: ["分镜脚本待确认"],
          paid: true,
        }),
      );
    } else {
      stages.push(
        stageOf("audio", "ready", "尚未生成配音与逐句字幕", { action: "audio", paid: true }),
      );
    }
  } else if (input.audio.ready_count >= shotCount) {
    stages.push(
      stageOf(
        "audio",
        "done",
        `${input.audio.ready_count}/${shotCount} 镜已配音 · ${input.audio.cue_count} 句字幕${
          input.audio.bgm ? ` · BGM《${input.audio.bgm.title}》` : ""
        }`,
      ),
    );
  } else {
    stages.push(
      stageOf(
        "audio",
        "ready",
        `${input.audio.ready_count}/${shotCount} 就绪${input.audio.failed_count ? ` · ${input.audio.failed_count} 个失败` : ""}`,
        { action: "audio", paid: true },
      ),
    );
  }

  if (!videosReady || !audioReady) {
    stages.push(
      stageOf("assemble", "blocked", "逐镜视频与配音未全部就绪", {
        blockers: [
          ...(videosReady ? [] : ["逐镜视频未全部就绪"]),
          ...(audioReady ? [] : ["配音字幕未全部就绪"]),
        ],
      }),
    );
  } else if (input.assemblyError) {
    stages.push(stageOf("assemble", "blocked", input.assemblyError, { blockers: [input.assemblyError] }));
  } else if (!assembled) {
    stages.push(
      stageOf("assemble", "ready", `将拼接 ${shotCount} 镜、烧录字幕并输出 9:16 MP4`, {
        action: "assemble",
      }),
    );
  } else if (!assemblyFresh) {
    stages.push(stageOf("assemble", "ready", "素材已更新，需要重新合成", { action: "assemble" }));
  } else {
    const duration = input.assembly?.duration_sec ?? 0;
    stages.push(
      stageOf(
        "assemble",
        "done",
        `${duration.toFixed(2)} 秒 · ${input.assembly?.width}×${input.assembly?.height} · ${input.assembly?.fps}fps`,
      ),
    );
  }

  if (!assemblyFresh) {
    stages.push(
      stageOf("qa", "blocked", "成片未完成或已过期", { blockers: ["成片未完成或已过期"] }),
    );
  } else if (!finalConfirmed) {
    stages.push(
      stageOf("qa", "blocked", "请先确认成片，再质检出交付", { blockers: ["成片待确认"] }),
    );
  } else if (!input.qa) {
    stages.push(stageOf("qa", "ready", "检查规格、字幕、结构与交付清单", { action: "qa" }));
  } else if (!qaFresh) {
    stages.push(stageOf("qa", "ready", "成片已更新，需要重新质检", { action: "qa" }));
  } else if (input.qa.passed) {
    const human = input.qa.human;
    if (human?.verdict === "fail") {
      stages.push(
        stageOf(
          "qa",
          "ready",
          `人工复核不通过${human.failed_shots.length ? ` · 镜头 ${human.failed_shots.join("、")}` : ""}，修复后重新质检`,
          { action: "qa" },
        ),
      );
    } else if (human?.verdict === "pass") {
      stages.push(
        stageOf(
          "qa",
          "done",
          `自动+人工通过 · 交付 #${input.qa.deliverable_id ?? "—"} · ${input.qa.checks.filter((item) => item.passed).length}/${input.qa.checks.length} 项`,
        ),
      );
    } else {
      stages.push(
        stageOf(
          "qa",
          "ready",
          `自动质检通过 · 待人工确认交付 #${input.qa.deliverable_id ?? "—"}`,
        ),
      );
    }
  } else {
    stages.push(
      stageOf(
        "qa",
        "ready",
        `未通过 · ${input.qa.checks.filter((item) => !item.passed).length} 项待处理`,
        { action: "qa" },
      ),
    );
  }

  return stages;
}

function qaViewOf(row: DeliverableRow | null): RecipeQaView | null {
  if (!row) return null;
  const spec = asRecord(row.spec);
  const report = asRecord(row.qaReport);
  const checksRaw = Array.isArray(report.checks) ? report.checks : [];
  const checks: RecipeQaCheck[] = checksRaw.map((item) => {
    const entry = asRecord(item);
    return {
      key: asText(entry.key),
      label: asText(entry.label),
      passed: entry.passed === true,
      detail: asText(entry.detail),
    };
  });
  const storyboardRaw = Array.isArray(spec.storyboard) ? spec.storyboard : [];
  const storyboard: RecipeStoryboardRow[] = storyboardRaw.map((item) => {
    const entry = asRecord(item);
    return {
      index: Number(entry.index) || 0,
      start: Number(entry.start) || 0,
      end: Number(entry.end) || 0,
      shot_size: asText(entry.shot_size),
      role: asText(entry.role),
      visual: asText(entry.visual),
      script: asText(entry.script),
      text_overlay: asText(entry.text_overlay),
      selling_points: Array.isArray(entry.selling_points)
        ? entry.selling_points.map(asText).filter(Boolean)
        : [],
      keep: entry.keep !== false,
    };
  });
  const qaStatus = row.qaStatus as RecipeQaView["qa_status"];
  const videoQa = parseVideoQaReport(report);
  return {
    deliverable_id: row.id,
    qa_status: qaStatus,
    passed: qaStatus === "passed",
    vision: asRecord(report).vision === true,
    checks,
    shots: videoQa?.shots ?? [],
    human: parseHumanReview(report.human),
    first_review: parseHumanReview(report.first_review),
    first_pass: null,
    channel: asText(spec.channel) || row.channel || "",
    channel_label: asText(spec.channel_label),
    storyboard,
    storyboard_md: asText(spec.storyboard_md),
    storyboard_csv: asText(spec.storyboard_csv),
    video_url: asText(spec.video_url) || row.exportUrl,
    cover_url: asText(spec.cover_url),
    duration_sec: Number(spec.duration_sec) || 0,
    updated_at: row.updateTime ? row.updateTime.toISOString() : null,
  };
}

function channelChecksOf(
  spec: ChannelSpec,
  media: { width: number; height: number; duration_sec: number; size_bytes: number },
): RecipeQaCheck[] {
  return validateChannelMedia(spec, { kind: "video", ...media }).checks.map((check) => ({
    key: `channel_${check.key}`,
    label: `渠道·${check.label}`,
    passed: check.passed,
    detail: check.detail,
  }));
}

async function latestDeliverable(
  userId: number,
  runId: number | null,
): Promise<DeliverableRow | null> {
  if (!runId) return null;
  const rows = await db
    .select()
    .from(deliverables)
    .where(
      and(
        eq(deliverables.userId, userId),
        eq(deliverables.runId, runId),
        eq(deliverables.type, "video"),
      ),
    )
    .orderBy(desc(deliverables.updateTime), desc(deliverables.id))
    .limit(1);
  return rows[0] ?? null;
}

/** 首版通过率：只统计每条视频交付首次人工判定，返工后的复核不改变首版结果。 */
async function firstPassStats(userId: number): Promise<VideoQaFirstPass> {
  const rows = await db
    .select({ qaReport: deliverables.qaReport })
    .from(deliverables)
    .where(and(eq(deliverables.userId, userId), eq(deliverables.type, "video")));
  return computeFirstPass(
    rows.map((row) => parseHumanReview(asRecord(row.qaReport).first_review)),
  );
}

function clockOf(at: string): string {
  const value = at.trim();
  return value ? `${value.slice(0, 10)} ${value.slice(11, 16)}` : "";
}

function deriveCheckpoint(args: {
  key: RecipeCheckpointKey;
  ready: boolean;
  readyDetail: string;
  pendingDetail: string;
  signature: string;
  stored: StoredCheckpoint | undefined;
}): RecipeCheckpoint {
  const base = {
    key: args.key,
    label: RECIPE_CHECKPOINT_LABELS[args.key],
    description: RECIPE_CHECKPOINT_DESCRIPTIONS[args.key],
  };
  if (!args.ready) {
    return {
      ...base,
      status: "pending",
      detail: args.pendingDetail,
      at: args.stored?.at ?? null,
      target: "",
      note: "",
    };
  }
  if (args.stored && args.stored.signature === args.signature) {
    if (args.stored.status === "returned") {
      const target = args.stored.target;
      const targetLabel = target ? recipeStageLabel(target) : "";
      return {
        ...base,
        status: "returned",
        detail: `已退回${targetLabel ? `「${targetLabel}」` : "单步"}${args.stored.note ? `：${args.stored.note}` : ""}；处理后请重新确认`,
        at: args.stored.at,
        target,
        note: args.stored.note,
      };
    }
    return {
      ...base,
      status: "confirmed",
      detail: `已于 ${clockOf(args.stored.at)} 人工确认`,
      at: args.stored.at,
      target: "",
      note: args.stored.note,
    };
  }
  return {
    ...base,
    status: "ready",
    detail: args.readyDetail,
    at: null,
    target: "",
    note: args.stored?.note ?? "",
  };
}

function storyboardOf(plan: ViralClonePlan): RecipeStoryboardRow[] {
  return plan.shots.map((shot) => ({
    index: shot.index,
    start: shot.start,
    end: shot.end,
    shot_size: shot.shot_size,
    role: shot.role,
    visual: shot.visual,
    script: shot.script,
    text_overlay: shot.text_overlay,
    selling_points: shot.selling_points,
    keep: shot.keep,
  }));
}

export async function getViralCloneRecipe(
  userId: number,
  taskId: number,
): Promise<ViralCloneRecipeView> {
  let task;
  try {
    task = await getReverseTask(userId, taskId);
  } catch {
    throw new RecipeError("解析记录不存在", 404);
  }

  const [insight, products, videoProviders, ttsProviders, recipeRun, channelSpecs] =
    await Promise.all([
      findInsightBySource(userId, task.source_url),
      listProducts(userId, { limit: 200 }),
      listVideoProviders(),
      listTtsProviders(),
      findRecipeRun(userId, taskId),
      listChannelSpecs(),
    ]);

  let planView: ViralClonePlanView | null = null;
  let planError = "";
  if (insight) {
    try {
      planView = await getViralClonePlan(userId, taskId);
    } catch (cause) {
      if (cause instanceof ClonePlanError) planError = cause.message;
      else throw cause;
    }
  }
  const productId = planView?.plan.product_id ?? null;
  const productTitle = products.find((item) => item.id === productId)?.title ?? "";
  const planReady = Boolean(planView?.run_id) && planView?.ready === true;
  const shotCount = planView?.plan.shots.length ?? 0;

  let keyframes: ViralCloneKeyframeView | null = null;
  let keyframeError = "";
  if (planReady && productId) {
    try {
      keyframes = await getViralCloneKeyframes(userId, taskId);
    } catch (cause) {
      if (cause instanceof KeyframeError) keyframeError = cause.message;
      else throw cause;
    }
  }

  let videos: ViralCloneShotVideoView | null = null;
  let videoError = "";
  if (keyframes) {
    try {
      videos = await getViralCloneShotVideos(userId, taskId);
    } catch (cause) {
      if (cause instanceof ShotVideoError) videoError = cause.message;
      else throw cause;
    }
  }

  let audio: ViralCloneAudioView | null = null;
  let audioError = "";
  if (planReady) {
    try {
      audio = await getViralCloneAudio(userId, taskId);
    } catch (cause) {
      if (cause instanceof AudioError) audioError = cause.message;
      else throw cause;
    }
  }

  let assembly: ViralCloneAssemblyView | null = null;
  let assemblyError = "";
  const videosReady = Boolean(videos) && shotCount > 0 && videos!.ready_count >= shotCount;
  const audioReady = Boolean(audio) && shotCount > 0 && audio!.ready_count >= shotCount;
  if (planReady && productId && videosReady && audioReady) {
    try {
      assembly = await getViralCloneAssembly(userId, taskId);
    } catch (cause) {
      if (cause instanceof AssemblyError) assemblyError = cause.message;
      else throw cause;
    }
  }

  const deliverable = await latestDeliverable(userId, recipeRun?.id ?? null);
  const qa = qaViewOf(deliverable);
  if (qa) qa.first_pass = await firstPassStats(userId);

  const keyframesReady =
    Boolean(keyframes) && shotCount > 0 && keyframes!.ready_count >= shotCount;
  const assemblyFresh =
    Boolean(assembly?.video_url) && assembly?.status === "succeeded" && !assembly?.stale;
  const recipeOutput = outputOf(recipeRun);
  const storedCheckpoints = recipeOutput.checkpoints;
  const channel = recipeOutput.channel || defaultVideoChannel(task.platform);
  const channel_label = channelSpecs.find((item) => item.id === channel)?.label ?? "";
  const channels = channelSpecs.filter((item) => item.kind === "video" && item.enabled);
  const checkpoints: RecipeCheckpoint[] = [
    deriveCheckpoint({
      key: "plan",
      ready: planReady,
      readyDetail: "逐镜脚本已就绪，请确认分镜后再开始生成",
      pendingDetail: "完成改写方案后可确认",
      signature: planSignature(planView),
      stored: storedCheckpoints.plan,
    }),
    deriveCheckpoint({
      key: "keyframes",
      ready: keyframesReady,
      readyDetail: "每镜已有选定关键帧，请挑选确认后再提交图生视频",
      pendingDetail: "关键帧全部就绪后可确认",
      signature: keyframeSignature(keyframes),
      stored: storedCheckpoints.keyframes,
    }),
    deriveCheckpoint({
      key: "final",
      ready: assemblyFresh,
      readyDetail: "成片已生成，请确认画面与节奏后再质检出交付",
      pendingDetail: "成片完成后可确认",
      signature: finalSignature(assembly),
      stored: storedCheckpoints.final,
    }),
  ];
  const checkpointStates: CheckpointStates = {
    plan: checkpoints[0]!.status,
    keyframes: checkpoints[1]!.status,
    final: checkpoints[2]!.status,
  };
  const stages = buildStages({
    shotCount,
    insight,
    planView,
    planError,
    productId,
    keyframes,
    keyframeError,
    videos,
    videoError,
    audio,
    audioError,
    assembly,
    assemblyError,
    qa,
    checkpoints: checkpointStates,
  });

  const status: ViralCloneRecipeView["status"] =
    recipeRun?.status === "succeeded" ||
    recipeRun?.status === "failed" ||
    recipeRun?.status === "running"
      ? recipeRun.status
      : "draft";
  const next = stages.find((stage) => stage.status === "ready" && stage.action);
  const blockers = stages.flatMap((stage) => stage.blockers);
  const nextCheckpoint = checkpoints.find((item) => item.status === "ready")?.key ?? "";
  const planSummary: RecipePlanSummary | null = planView
    ? {
        run_id: planView.run_id,
        product_id: planView.plan.product_id,
        shots: storyboardOf(planView.plan),
      }
    : null;
  const keyframeSummary: RecipeKeyframeSummary | null = keyframes
    ? {
        run_id: keyframes.keyframe_run_id,
        shots: keyframes.shots.map((shot) => ({
          index: shot.index,
          status: shot.status,
          keyframe_url: shot.keyframe_url,
          selected_task_id: shot.selected_task_id,
          stale: shot.stale,
          candidates: shot.candidates
            .filter((candidate) => candidate.url)
            .map((candidate) => ({
              task_id: candidate.task_id,
              url: candidate.url,
              state: candidate.state,
            })),
        })),
      }
    : null;
  const finalSummary: RecipeFinalSummary | null =
    assembly && assembly.video_url
      ? {
          video_url: assembly.video_url,
          cover_url: assembly.cover_url,
          duration_sec: assembly.duration_sec,
          width: assembly.width,
          height: assembly.height,
          stale: assembly.stale,
          assembled_at: assembly.assembled_at,
        }
      : null;

  return {
    task_id: task.id,
    run_id: recipeRun?.id ?? null,
    status,
    error: outputOf(recipeRun).error,
    source_url: task.source_url,
    platform: task.platform,
    insight_status: insight?.status ?? "",
    product_id: productId,
    product_title: productTitle,
    product_options: products.map((item) => ({
      id: item.id,
      title: item.title,
      status: item.status,
      cover_url: item.cover_url,
      selling_points: item.selling_points,
    })),
    shot_count: shotCount,
    keyframe_ready_count: keyframes?.ready_count ?? 0,
    video_ready_count: videos?.ready_count ?? 0,
    audio_ready_count: audio?.ready_count ?? 0,
    video_providers: videoProviders,
    tts_providers: ttsProviders,
    channel,
    channel_label,
    channels,
    stages,
    next_action: next?.action ?? "",
    blockers,
    checkpoints,
    next_checkpoint: nextCheckpoint,
    plan: planSummary,
    keyframes: keyframeSummary,
    final: finalSummary,
    qa,
    updated_at: recipeRun?.updateTime ? recipeRun.updateTime.toISOString() : null,
  };
}

type ScriptRewrite = { index: number; script: string; text_overlay: string; selling_points: string[] };

function clipped(value: string, max: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length > max ? clean.slice(0, max) : clean;
}

function fallbackScripts(
  plan: ViralClonePlan,
  productTitle: string,
  sellingPoints: string[],
): ScriptRewrite[] {
  const points = sellingPoints.length ? sellingPoints : [productTitle];
  return plan.shots.map((shot, index) => {
    const point = points[index % points.length] ?? productTitle;
    let script: string;
    if (shot.role === "hook" || index === 0) {
      script = `${productTitle}，${point}，先看实测。`;
    } else if (shot.role === "cta" || index === plan.shots.length - 1) {
      script = `想要同款${productTitle}，点左下角，${point}。`;
    } else {
      script = `${point}，${shot.visual || "实测展示"}。`;
    }
    return {
      index: shot.index,
      script: clipped(script, 80),
      text_overlay: clipped(shot.text_overlay || points[0] || productTitle, 30),
      selling_points: [point],
    };
  });
}

function parseScriptRewrites(value: unknown): ScriptRewrite[] {
  const raw = asRecord(value);
  const list = Array.isArray(value)
    ? value
    : Array.isArray(raw.shots)
      ? raw.shots
      : Array.isArray(raw.data)
        ? raw.data
        : [];
  const seen = new Set<number>();
  const result: ScriptRewrite[] = [];
  for (const item of list) {
    const entry = asRecord(item);
    const index = Number(entry.index);
    if (!Number.isSafeInteger(index) || index <= 0 || seen.has(index)) continue;
    const script = asText(entry.script);
    if (!script) continue;
    seen.add(index);
    result.push({
      index,
      script: clipped(script, 80),
      text_overlay: clipped(asText(entry.text_overlay), 30),
      selling_points: Array.isArray(entry.selling_points)
        ? entry.selling_points.map((point) => clipped(asText(point), 40)).filter(Boolean).slice(0, 5)
        : [],
    });
  }
  return result;
}

async function rewritePlan(
  userId: number,
  taskId: number,
  recipeRunId: number,
  view: ViralClonePlanView,
  productId: number,
): Promise<{ usedLlm: boolean; note: string }> {
  const plan = view.plan;
  if (!plan.shots.length) {
    throw new RecipeError("原片分镜为空，无法自动改写；请先重新解析原片", 422);
  }
  const product = view.products.find((item) => item.id === productId);
  if (!product) throw new RecipeError("所选商品不存在", 400);
  const sellingPoints = product.selling_points.length
    ? product.selling_points
    : plan.selling_points;
  const keep = plan.keep.length ? plan.keep : ["原片镜头顺序", "原片节奏"];
  const replace = plan.replace.length ? plan.replace : [product.title];

  let rewrites: ScriptRewrite[] = [];
  let usedLlm = false;
  let note = "";
  if (plan.shots.every((shot) => shot.script.trim())) {
    note = "方案已有逐镜脚本，保留现有脚本";
  } else {
    try {
      const result = await optionalScene(
        "copy_generate",
        async (config, report) => {
          const raw = await chatCompletion(
            config,
            [
              {
                role: "system",
                content:
                  "你是短视频带货编剧，保留原片镜头结构与节奏，只把内容替换成目标商品。只输出 JSON，不要输出 Markdown 或解释。",
              },
              {
                role: "user",
                content:
                  `目标商品：${product.title}\n` +
                  `商品卖点：${sellingPoints.join("、") || "未填写"}\n` +
                  `需保留：${keep.join("、")}\n` +
                  `需替换：${replace.join("、")}\n` +
                  `原片分镜：\n${plan.shots
                    .map(
                      (shot) =>
                        `${shot.index}. ${shot.start.toFixed(1)}–${shot.end.toFixed(1)}s 景别${shot.shot_size || "中景"} 角色${shot.role || "展示"} 画面${shot.visual || "—"} 原口播${shot.original_narration || "—"}`,
                    )
                    .join("\n")}\n\n` +
                  `只输出 JSON：{"shots":[{"index":1,"script":"不超过60字的口播，可被 TTS 直接朗读","text_overlay":"不超过20字花字，可空","selling_points":["本镜卖点"]}]}。` +
                  "镜头数必须与输入一致，只能使用给定序号；口播口语化，不使用极限词、功效承诺或价格误导。",
              },
            ],
            { json: true, temperature: 0.4, onUsage: report },
          );
          return parseJsonLoose(raw);
        },
        {
          userId,
          capability: "text.generate",
          runId: recipeRunId,
          stepKey: "viral_clone_recipe_plan",
        },
      );
      rewrites = parseScriptRewrites(result);
      usedLlm = rewrites.length > 0;
      if (!usedLlm) note = "文案模型未返回可用脚本，使用规则兜底脚本";
    } catch (cause) {
      note = `文案模型调用失败，已用规则兜底脚本：${
        cause instanceof Error ? cause.message.slice(0, 120) : "未知错误"
      }`;
    }
    if (!rewrites.length) rewrites = fallbackScripts(plan, product.title, sellingPoints);
  }

  const byIndex = new Map(rewrites.map((item) => [item.index, item]));
  const shots = plan.shots.map((shot) => {
    const rewrite = byIndex.get(shot.index);
    return {
      index: shot.index,
      script: rewrite?.script || shot.script,
      text_overlay: rewrite ? rewrite.text_overlay || shot.text_overlay : shot.text_overlay,
      selling_points: rewrite?.selling_points.length
        ? rewrite.selling_points
        : shot.selling_points,
    };
  });

  const saved = await saveViralClonePlan(userId, taskId, {
    product_id: productId,
    keep,
    replace,
    selling_points: sellingPoints.length ? sellingPoints : plan.selling_points,
    shots,
  });
  if (saved.issues.length) {
    throw new RecipeError(`改写方案仍有缺口：${saved.issues.join("；")}`, 422);
  }
  return { usedLlm, note: note || (usedLlm ? "已用文案模型生成逐镜脚本" : "已使用规则兜底脚本") };
}

async function autoSelectKeyframes(
  userId: number,
  taskId: number,
  view: ViralCloneKeyframeView,
): Promise<number> {
  let selected = 0;
  for (const shot of view.shots) {
    if (shot.keyframe_url) continue;
    const candidate = shot.candidates.find((item) => item.state === "succeeded" && item.url);
    if (!candidate) continue;
    try {
      await selectViralCloneKeyframe(userId, taskId, {
        shot_index: shot.index,
        task_id: candidate.task_id,
      });
      selected += 1;
    } catch {
      // 单个镜头选帧失败不阻断整条流程，下一轮刷新会重试。
    }
  }
  return selected;
}

async function produceQa(
  userId: number,
  taskId: number,
  recipeRunId: number,
  requestedChannel = "",
): Promise<RecipeQaView> {
  let plan: ViralClonePlanView;
  let audio: ViralCloneAudioView;
  let assembly: ViralCloneAssemblyView;
  try {
    plan = await getViralClonePlan(userId, taskId);
    audio = await getViralCloneAudio(userId, taskId);
    assembly = await getViralCloneAssembly(userId, taskId);
  } catch (cause) {
    if (
      cause instanceof ClonePlanError ||
      cause instanceof AudioError ||
      cause instanceof AssemblyError
    ) {
      throw new RecipeError(cause.message, cause.status);
    }
    throw cause;
  }
  if (!assembly.video_url) {
    throw new RecipeError("还没有成片，无法质检", 409);
  }

  let platform = "";
  try {
    platform = (await getReverseTask(userId, taskId)).platform;
  } catch {
    platform = "";
  }
  const storedChannel = outputOf(await recipeRunOf(userId, recipeRunId)).channel;
  const channel = requestedChannel || storedChannel || defaultVideoChannel(platform);
  const channelSpec = await getChannelSpec(channel);
  if (!channelSpec || channelSpec.kind !== "video") {
    throw new RecipeError("所选交付渠道不存在或不是视频渠道", 400);
  }
  if (!channelSpec.enabled) {
    throw new RecipeError(`渠道「${channelSpec.label}」已停用，不能作为交付渠道`, 409);
  }

  const shots = plan.plan.shots;
  const storyboard = storyboardOf(plan.plan);
  const productTitle = plan.products.find((item) => item.id === plan.plan.product_id)?.title ?? "";

  const duration = assembly.duration_sec;
  const cuesPerShot = assembly.shots.map((shot) => shot.cues.length);
  const checks: RecipeQaCheck[] = [
    {
      key: "video",
      label: "成片可播放下载",
      passed: Boolean(assembly.video_url),
      detail: assembly.video_url ? "已生成 MP4" : "缺少成片",
    },
    {
      key: "duration",
      label: "时长 15–60 秒",
      passed: duration >= 15 && duration <= 60,
      detail: `${duration.toFixed(2)} 秒`,
    },
    {
      key: "ratio",
      label: "9:16 竖屏规格",
      passed:
        assembly.width === 720 &&
        assembly.height === 1280 &&
        (assembly.fps === 30 || assembly.fps === 0),
      detail: `${assembly.width}×${assembly.height} · ${assembly.fps}fps`,
    },
    {
      key: "subtitle",
      label: "逐句字幕已烧录",
      passed: Boolean(assembly.subtitle_srt) && audio.cue_count > 0,
      detail: `${audio.cue_count} 句字幕`,
    },
    {
      key: "voice",
      label: "每镜都有配音",
      passed: shots.length > 0 && shots.every((shot) => cuesPerShot[shot.index - 1] > 0),
      detail: shots.length
        ? shots
            .filter((shot) => !(cuesPerShot[shot.index - 1] > 0))
            .map((shot) => `镜头 ${shot.index}`)
            .join("、") || "全部镜头有配音"
        : "没有分镜",
    },
    {
      key: "structure",
      label: "分镜结构与原片一致",
      passed: shots.length > 0 && assembly.shots.length === shots.length,
      detail: `${shots.length} 镜 · 成片 ${assembly.shots.length} 镜`,
    },
    {
      key: "product",
      label: "已绑定商品",
      passed: plan.plan.product_id !== null && Boolean(productTitle),
      detail: productTitle || "未绑定商品",
    },
  ];
  let videoQa: Awaited<ReturnType<typeof inspectVideoQa>>["report"] | null = null;
  let videoQaError = "";
  const shotVideos = assembly.shots
    .filter((shot) => shot.video_url)
    .map((shot) => ({ index: shot.index, video_url: shot.video_url }));
  try {
    const referenceUrl = plan.plan.product_id
      ? ((await productImageReferenceUrls(userId, plan.plan.product_id))[0] ?? "")
      : "";
    const result = await inspectVideoQa({
      userId,
      runId: recipeRunId,
      videoUrl: assembly.video_url,
      shots: shotVideos,
      referenceUrl,
    });
    videoQa = result.report;
  } catch (cause) {
    videoQaError = cause instanceof Error ? cause.message.slice(0, 120) : "视频视觉质检失败";
  }
  for (const id of VIDEO_QA_CHECK_IDS) {
    const check = videoQa?.checks.find((item) => item.id === id);
    const ok = check ? check.status === "passed" || (id === "person" && check.status === "skipped") : false;
    checks.push({
      key: id,
      label: VIDEO_QA_CHECK_LABELS[id],
      passed: ok,
      detail: check
        ? check.failed_shots.length
          ? `镜头 ${check.failed_shots.join("、")} · ${check.note}`
          : check.note
        : videoQaError || "未执行视觉检查",
    });
  }
  checks.push(
    ...channelChecksOf(channelSpec, {
      width: assembly.width,
      height: assembly.height,
      duration_sec: assembly.duration_sec,
      size_bytes: assembly.size_bytes,
    }),
  );
  const passed = checks.every((item) => item.passed);
  const storyboardMd = buildStoryboardMarkdown(storyboard, {
    task_id: taskId,
    source_url: plan.source_url,
    product_title: productTitle,
  });
  const storyboardCsv = buildStoryboardCsv(storyboard);
  const report = {
    passed,
    score: checks.length ? checks.filter((item) => item.passed).length / checks.length : 0,
    checks,
    shots: videoQa?.shots ?? [],
    video_url: assembly.video_url,
    vision: videoQa?.vision ?? false,
    checked_at: new Date().toISOString(),
    channel: channelSpec.id,
    channel_label: channelSpec.label,
    scope:
      "结构、规格、字幕、商品一致性、文字与人物异常自动检查；视频交付仍需人工确认（M3-OPS-01）",
    human: undefined as VideoQaHumanReview | undefined,
    first_review: undefined as VideoQaHumanReview | undefined,
  };
  const spec = {
    task_id: taskId,
    source_url: plan.source_url,
    product_id: plan.plan.product_id,
    product_title: productTitle,
    recipe_key: VIRAL_CLONE_RECIPE,
    recipe_version: VIRAL_CLONE_RECIPE_VERSION,
    storyboard,
    storyboard_md: storyboardMd,
    storyboard_csv: storyboardCsv,
    video_url: assembly.video_url,
    cover_url: assembly.cover_url,
    duration_sec: assembly.duration_sec,
    width: assembly.width,
    height: assembly.height,
    fps: assembly.fps,
    bgm_title: audio.bgm?.title ?? "",
    cue_count: audio.cue_count,
    channel: channelSpec.id,
    channel_label: channelSpec.label,
  };
  const assets = [
    { type: "video", role: "final", url: assembly.video_url },
    ...(assembly.cover_url ? [{ type: "image", role: "cover", url: assembly.cover_url }] : []),
  ];
  const title = `爆款复刻 · ${productTitle || `任务 ${taskId}`}`;

  const existing = await latestDeliverable(userId, recipeRunId);
  const previous = asRecord(existing?.qaReport);
  const sameVideo = asText(previous.video_url) === assembly.video_url;
  const keptHuman = sameVideo ? parseHumanReview(previous.human) : null;
  if (keptHuman) report.human = keptHuman;
  const keptFirst = parseHumanReview(previous.first_review);
  if (keptFirst) report.first_review = keptFirst;
  let row: DeliverableRow;
  if (existing) {
    const [updated] = await db
      .update(deliverables)
      .set({
        title,
        spec,
        assets,
        channel: channelSpec.id,
        qaStatus: passed ? "passed" : "failed",
        qaReport: report,
        exportUrl: assembly.video_url,
        status: passed && report.human?.verdict === "pass" ? "ready" : "draft",
        meta: {
          task_id: taskId,
          product_id: plan.plan.product_id,
          recipe_run_id: recipeRunId,
          qa_checked_at: report.checked_at,
        },
        updateTime: new Date(),
      })
      .where(and(eq(deliverables.id, existing.id), eq(deliverables.userId, userId)))
      .returning();
    if (!updated) throw new RecipeError("交付记录更新失败", 502);
    row = updated;
  } else {
    const [created] = await db
      .insert(deliverables)
      .values({
        userId,
        runId: recipeRunId,
        type: "video",
        channel: channelSpec.id,
        title,
        spec,
        assets,
        qaStatus: passed ? "passed" : "failed",
        qaReport: report,
        exportUrl: assembly.video_url,
        status: passed && report.human?.verdict === "pass" ? "ready" : "draft",
        meta: {
          task_id: taskId,
          product_id: plan.plan.product_id,
          recipe_run_id: recipeRunId,
          qa_checked_at: report.checked_at,
        },
        updateTime: new Date(),
      })
      .returning();
    if (!created) throw new RecipeError("交付记录创建失败", 502);
    row = created;
  }
  await writeRecipeState(userId, recipeRunId, {
    qaDeliverableId: row.id,
    channel: channelSpec.id,
  });
  const view = qaViewOf(row);
  if (!view) throw new RecipeError("交付记录读取失败", 502);
  return view;
}

function parseAction(raw: unknown): RecipeAction {
  const action = asText(raw) as RecipeAction;
  if (!ACTIVE_ACTIONS.has(action)) throw new RecipeError("未知操作", 400);
  return action;
}

function parseCheckpoint(raw: unknown): RecipeCheckpointKey {
  const key = asText(raw) as RecipeCheckpointKey;
  if (!RECIPE_CHECKPOINT_KEYS.includes(key)) throw new RecipeError("未知检查点", 400);
  return key;
}

function parseReturnTarget(raw: unknown): RecipeStageKey {
  const target = asText(raw) as RecipeStageKey;
  if (!RETURN_TARGETS.has(target)) throw new RecipeError("退回目标不正确", 400);
  return target;
}

async function recipeRunOf(userId: number, runId: number): Promise<RecipeRun | null> {
  const [row] = await db
    .select()
    .from(runs)
    .where(and(eq(runs.id, runId), eq(runs.userId, userId)))
    .limit(1);
  return row ?? null;
}

async function assertPlanConfirmed(
  userId: number,
  taskId: number,
  recipeRunId: number,
): Promise<void> {
  let planView: ViralClonePlanView | null = null;
  try {
    planView = await getViralClonePlan(userId, taskId);
  } catch {
    planView = null;
  }
  const stored = outputOf(await recipeRunOf(userId, recipeRunId)).checkpoints.plan;
  const confirmed =
    Boolean(planView?.run_id) &&
    planView?.ready === true &&
    stored?.status === "confirmed" &&
    stored.signature === planSignature(planView!);
  if (!confirmed) {
    throw new RecipeError("请先在 Recipe 检查点确认分镜脚本，再提交该步骤", 409);
  }
}

async function assertKeyframesConfirmed(
  userId: number,
  taskId: number,
  recipeRunId: number,
): Promise<void> {
  let view: ViralCloneKeyframeView | null = null;
  try {
    view = await getViralCloneKeyframes(userId, taskId);
  } catch {
    view = null;
  }
  const stored = outputOf(await recipeRunOf(userId, recipeRunId)).checkpoints.keyframes;
  const confirmed =
    Boolean(view?.keyframe_run_id) &&
    view!.shots.length > 0 &&
    view!.ready_count >= view!.shots.length &&
    view!.generating_count === 0 &&
    stored?.status === "confirmed" &&
    stored.signature === keyframeSignature(view!);
  if (!confirmed) {
    throw new RecipeError("请先在 Recipe 检查点确认关键帧挑选，再提交逐镜视频", 409);
  }
}

async function assertFinalConfirmed(
  userId: number,
  taskId: number,
  recipeRunId: number,
): Promise<void> {
  let assembly: ViralCloneAssemblyView | null = null;
  try {
    assembly = await getViralCloneAssembly(userId, taskId);
  } catch {
    assembly = null;
  }
  if (!assembly?.video_url || assembly.status !== "succeeded" || assembly.stale) {
    throw new RecipeError("成片未完成或已过期，无法质检出交付", 409);
  }
  const stored = outputOf(await recipeRunOf(userId, recipeRunId)).checkpoints.final;
  if (!(stored?.status === "confirmed" && stored.signature === finalSignature(assembly))) {
    throw new RecipeError("请先确认成片，再质检出交付", 409);
  }
}

function parseVerdict(raw: unknown): VideoQaHumanReview["verdict"] {
  const value = asText(raw);
  if (value !== "pass" && value !== "fail") {
    throw new RecipeError("请选择人工复核结论（pass/fail）", 400);
  }
  return value;
}

async function reviewRecipeQa(
  userId: number,
  taskId: number,
  recipeRunId: number,
  payload: RecipeActionInput,
): Promise<string> {
  const verdict = parseVerdict(payload.verdict);
  const note = clipped(asText(payload.note), 200);
  let assembly: ViralCloneAssemblyView;
  try {
    assembly = await getViralCloneAssembly(userId, taskId);
  } catch (cause) {
    if (cause instanceof AssemblyError) throw new RecipeError(cause.message, cause.status);
    throw cause;
  }
  if (!assembly.video_url || assembly.status !== "succeeded" || assembly.stale) {
    throw new RecipeError("成片未完成或已过期，无法人工复核", 409);
  }
  const row = await latestDeliverable(userId, recipeRunId);
  if (!row) throw new RecipeError("请先运行自动质检，再进行人工确认", 409);
  const report = asRecord(row.qaReport);
  if (asText(report.video_url) !== assembly.video_url) {
    throw new RecipeError("成片已更新，请重新质检后再人工确认", 409);
  }
  if (verdict === "pass" && row.qaStatus !== "passed") {
    throw new RecipeError("自动质检未通过，不能人工放行；请修复问题后重新质检", 409);
  }
  if (verdict === "pass") {
    const channelSpec = await getChannelSpec(row.channel);
    if (!channelSpec || channelSpec.kind !== "video" || !channelSpec.enabled) {
      throw new RecipeError("交付渠道不可用，请重新选择渠道并质检", 409);
    }
    const failed = channelChecksOf(channelSpec, {
      width: assembly.width,
      height: assembly.height,
      duration_sec: assembly.duration_sec,
      size_bytes: assembly.size_bytes,
    }).filter((check) => !check.passed);
    if (failed.length) {
      throw new RecipeError(
        `渠道规格不合规（${channelSpec.label}）：${failed
          .map((check) => `${check.label.replace("渠道·", "")} ${check.detail}`)
          .join("；")}`.slice(0, 300),
        409,
      );
    }
  }
  const allowed = new Set(
    (Array.isArray(report.shots) ? report.shots : [])
      .map((item) => Number(asRecord(item).index))
      .filter((index) => Number.isInteger(index) && index > 0),
  );
  const requested = Array.isArray(payload.failed_shots)
    ? payload.failed_shots.map(Number)
    : [];
  const failedShots = [...new Set(requested)].filter(
    (index) => Number.isInteger(index) && index > 0 && allowed.has(index),
  );
  if (verdict === "fail" && !failedShots.length && !note) {
    throw new RecipeError("请标记未通过的镜头或填写原因", 400);
  }
  const review: VideoQaHumanReview = {
    verdict,
    reviewer_id: userId,
    at: Math.floor(Date.now() / 1000),
    note,
    failed_shots: failedShots,
  };
  const [updated] = await db
    .update(deliverables)
    .set({
      qaReport: withHumanReview(report, review),
      status: verdict === "pass" ? "ready" : "draft",
      updateTime: new Date(),
    })
    .where(and(eq(deliverables.id, row.id), eq(deliverables.userId, userId)))
    .returning();
  if (!updated) throw new RecipeError("交付记录更新失败", 502);
  return verdict === "pass"
    ? "人工复核通过，交付已就绪"
    : `人工复核不通过${failedShots.length ? `：镜头 ${failedShots.join("、")}` : ""}，请定位修复后重新质检`;
}

async function confirmRecipeCheckpoint(
  userId: number,
  taskId: number,
  recipeRunId: number,
  checkpoint: RecipeCheckpointKey,
): Promise<string> {
  if (checkpoint === "plan") {
    let planView: ViralClonePlanView;
    try {
      planView = await getViralClonePlan(userId, taskId);
    } catch (cause) {
      if (cause instanceof ClonePlanError) throw new RecipeError(cause.message, cause.status);
      throw cause;
    }
    if (!planView.run_id || !planView.ready) {
      throw new RecipeError("改写方案尚未就绪，无法确认分镜", 409);
    }
    await writeRecipeState(userId, recipeRunId, {
      checkpoint: { key: "plan", status: "confirmed", signature: planSignature(planView) },
    });
    return "分镜脚本已确认，可提交关键帧与配音";
  }

  if (checkpoint === "keyframes") {
    let view: ViralCloneKeyframeView;
    try {
      view = await getViralCloneKeyframes(userId, taskId);
    } catch (cause) {
      if (cause instanceof KeyframeError) throw new RecipeError(cause.message, cause.status);
      throw cause;
    }
    const selected = await autoSelectKeyframes(userId, taskId, view);
    if (selected) view = await getViralCloneKeyframes(userId, taskId);
    if (!view.keyframe_run_id || !view.shots.length) {
      throw new RecipeError("还没有关键帧可确认，请先生成", 409);
    }
    if (view.generating_count > 0) {
      throw new RecipeError("还有关键帧在生成中，请刷新状态后再确认", 409);
    }
    if (view.ready_count < view.shots.length) {
      const missing = view.shots.filter((shot) => !shot.keyframe_url).map((shot) => `镜头 ${shot.index}`);
      throw new RecipeError(`还有镜头未选定关键帧：${missing.join("、") || "未知"}`, 409);
    }
    await writeRecipeState(userId, recipeRunId, {
      checkpoint: { key: "keyframes", status: "confirmed", signature: keyframeSignature(view) },
    });
    return `关键帧已确认：${view.shots.length} 镜，可提交逐镜视频`;
  }

  let assembly: ViralCloneAssemblyView;
  try {
    assembly = await getViralCloneAssembly(userId, taskId);
  } catch (cause) {
    if (cause instanceof AssemblyError) throw new RecipeError(cause.message, cause.status);
    throw cause;
  }
  if (!assembly.video_url || assembly.status !== "succeeded") {
    throw new RecipeError("还没有可确认的成片，请先合成", 409);
  }
  if (assembly.stale) {
    throw new RecipeError("素材已更新，请先重新合成成片再确认", 409);
  }
  const signature = finalSignature(assembly);
  const run = await recipeRunOf(userId, recipeRunId);
  const stored = outputOf(run).checkpoints.final;
  if (stored?.status === "returned" && stored.signature === signature) {
    throw new RecipeError("成片已退回，请先重新合成或重做单镜后再确认", 409);
  }
  await writeRecipeState(userId, recipeRunId, {
    checkpoint: { key: "final", status: "confirmed", signature },
  });
  return "成片已确认，可执行质检并生成交付";
}

async function returnRecipeStage(
  userId: number,
  taskId: number,
  recipeRunId: number,
  target: RecipeStageKey,
  note: string,
): Promise<string> {
  if (target === "plan") {
    let planView: ViralClonePlanView | null = null;
    try {
      planView = await getViralClonePlan(userId, taskId);
    } catch {
      planView = null;
    }
    if (!planView?.run_id) throw new RecipeError("还没有改写方案可退回", 409);
    await writeRecipeState(userId, recipeRunId, {
      checkpoint: {
        key: "plan",
        status: "returned",
        signature: planSignature(planView),
        target,
        note,
      },
      clearCheckpoints: ["keyframes", "final"],
    });
    return "已退回改写方案：修改脚本后重新确认分镜";
  }

  if (target === "keyframes") {
    let view: ViralCloneKeyframeView | null = null;
    try {
      view = await getViralCloneKeyframes(userId, taskId);
    } catch {
      view = null;
    }
    if (!view?.keyframe_run_id) throw new RecipeError("还没有关键帧可退回", 409);
    await writeRecipeState(userId, recipeRunId, {
      checkpoint: {
        key: "keyframes",
        status: "returned",
        signature: keyframeSignature(view),
        target,
        note,
      },
      clearCheckpoints: ["final"],
    });
    return "已退回关键帧挑选：可单镜重做或换候选，再重新确认";
  }

  let assembly: ViralCloneAssemblyView | null = null;
  try {
    assembly = await getViralCloneAssembly(userId, taskId);
  } catch {
    assembly = null;
  }
  if (!assembly?.video_url) throw new RecipeError("还没有成片可退回", 409);
  await writeRecipeState(userId, recipeRunId, {
    checkpoint: {
      key: "final",
      status: "returned",
      signature: finalSignature(assembly),
      target,
      note,
    },
  });
  return target === "videos"
    ? "已退回成片确认：可到逐镜视频页重做单镜，再重新合成与确认"
    : "已退回成片确认：可调整 BGM 或重新合成成片，再重新确认";
}

function asPositiveInt(raw: unknown): number | null {
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function translateCause(cause: unknown): RecipeError {
  if (cause instanceof RecipeError) return cause;
  if (cause instanceof InsightError) {
    return new RecipeError(cause.message, cause.status as RecipeError["status"]);
  }
  if (
    cause instanceof ClonePlanError ||
    cause instanceof KeyframeError ||
    cause instanceof ShotVideoError ||
    cause instanceof AudioError ||
    cause instanceof AssemblyError
  ) {
    return new RecipeError(cause.message, cause.status);
  }
  return new RecipeError(
    cause instanceof Error ? cause.message.slice(0, 300) : "Recipe 执行失败",
    502,
  );
}

export async function runViralCloneRecipeAction(
  userId: number,
  taskId: number,
  payload: RecipeActionInput,
): Promise<{ view: ViralCloneRecipeView; action: RecipeAction; message: string }> {
  const action = parseAction(payload.action);
  if (PAID_ACTIONS.has(action) && payload.confirm !== true) {
    throw new RecipeError("该步骤会调用外部生成服务并可能扣点，请确认后继续", 409);
  }

  let task;
  try {
    task = await getReverseTask(userId, taskId);
  } catch {
    throw new RecipeError("解析记录不存在", 404);
  }
  if (activeTasks.has(taskId)) throw new RecipeError("Recipe 正在执行，请稍候再试", 409);
  activeTasks.add(taskId);

  const recipeRun = await ensureRecipeRun(userId, task);
  const productId = asPositiveInt(payload.product_id);
  await writeRecipeState(userId, recipeRun.id, {
    status: "running",
    error: "",
    ...(productId ? { productId } : {}),
    inputs: {
      task_id: taskId,
      source_url: task.source_url,
      ...(productId ? { product_id: productId } : {}),
      ...(asText(payload.provider) ? { video_provider: asText(payload.provider) } : {}),
      ...(asText(payload.tts_provider) ? { tts_provider: asText(payload.tts_provider) } : {}),
    },
  });

  let stage: RecipeStageKey | null = null;
  try {
    let message = "";

    if (action === "understand") {
      stage = "understand";
      const insight = await buildReverseInsight(userId, taskId);
      message = `原片理解完成：${insight.shots.shots.length} 镜 · 状态 ${insight.insight.status}`;
    } else if (action === "plan") {
      stage = "plan";
      const planView = await getViralClonePlan(userId, taskId);
      const targetProduct = productId ?? planView.plan.product_id;
      if (!targetProduct) throw new RecipeError("请先选择要绑定的商品", 409);
      const result = await rewritePlan(userId, taskId, recipeRun.id, planView, targetProduct);
      await writeRecipeState(userId, recipeRun.id, { productId: targetProduct });
      message = result.note;
    } else if (action === "keyframes") {
      stage = "keyframes";
      await assertPlanConfirmed(userId, taskId, recipeRun.id);
      const generated = await generateViralCloneKeyframes(userId, taskId, { missing: true });
      const refreshed = generated.view;
      const selected = await autoSelectKeyframes(userId, taskId, refreshed);
      message =
        generated.generated_shots > 0
          ? `已提交 ${generated.submitted_tasks} 个关键帧任务，自动选定 ${selected} 镜`
          : `没有缺失的关键帧${selected ? `，自动选定 ${selected} 镜` : ""}`;
    } else if (action === "videos") {
      stage = "videos";
      await assertKeyframesConfirmed(userId, taskId, recipeRun.id);
      const provider =
        asText(payload.provider) || (await listVideoProviders())[0]?.provider || "";
      if (!provider) throw new RecipeError("还没有可用的视频服务商，请先在后台配置", 409);
      const result = await generateViralCloneShotVideos(userId, taskId, {
        missing: true,
        provider,
      });
      message =
        result.generated_shots > 0
          ? `已提交 ${result.submitted_tasks} 个逐镜视频任务（${result.points} 点）`
          : "没有缺失的逐镜视频";
    } else if (action === "audio") {
      stage = "audio";
      await assertPlanConfirmed(userId, taskId, recipeRun.id);
      const providers = await listTtsProviders();
      const provider =
        asText(payload.tts_provider) ||
        providers[0]?.provider ||
        "";
      if (!provider) throw new RecipeError("还没有可用的语音合成服务商，请先在后台配置", 409);
      const voice =
        asText(payload.voice) || providers.find((item) => item.provider === provider)?.voice || "";
      const result = await generateViralCloneAudio(userId, taskId, {
        missing: true,
        provider,
        voice,
      });
      message =
        result.generated_shots > 0
          ? `已配音 ${result.succeeded_shots} 镜、${result.cue_count} 句字幕${
              result.failed_shots ? `，失败 ${result.failed_shots} 镜` : ""
            }`
          : "没有缺失的配音";
    } else if (action === "assemble") {
      stage = "assemble";
      if (payload.bgm_id !== undefined) {
        await setViralCloneAudioBgm(userId, taskId, {
          bgm_id: payload.bgm_id,
          volume: payload.bgm_volume,
        });
      }
      const result = await assembleViralCloneFilm(userId, taskId);
      message = `成片合成完成：${result.view.duration_sec.toFixed(2)} 秒 · ${result.view.width}×${result.view.height}`;
    } else if (action === "qa") {
      stage = "qa";
      await assertFinalConfirmed(userId, taskId, recipeRun.id);
      const qa = await produceQa(userId, taskId, recipeRun.id, asText(payload.channel));
      message = qa.passed
        ? `自动质检通过，已生成交付 #${qa.deliverable_id} 与分镜表，待人工确认`
        : `质检未通过：${qa.checks.filter((item) => !item.passed).map((item) => item.label).join("、")}`;
    } else if (action === "review") {
      stage = "qa";
      message = await reviewRecipeQa(userId, taskId, recipeRun.id, payload);
    } else if (action === "confirm") {
      const checkpoint = parseCheckpoint(payload.checkpoint);
      stage = checkpoint === "final" ? "assemble" : checkpoint;
      message = await confirmRecipeCheckpoint(userId, taskId, recipeRun.id, checkpoint);
    } else if (action === "return") {
      const target = parseReturnTarget(payload.target_stage);
      stage = target;
      message = await returnRecipeStage(
        userId,
        taskId,
        recipeRun.id,
        target,
        clipped(asText(payload.note), 120),
      );
    } else {
      const kf = await refreshViralCloneKeyframes(userId, taskId);
      const selected = await autoSelectKeyframes(userId, taskId, kf);
      await refreshViralCloneShotVideos(userId, taskId);
      message = `状态已刷新${selected ? `，自动选定 ${selected} 镜关键帧` : ""}`;
    }

    const view = await getViralCloneRecipe(userId, taskId);
    const finalConfirmed =
      view.checkpoints.find((item) => item.key === "final")?.status === "confirmed";
    const humanPassed = view.qa?.human?.verdict === "pass";
    const finalStatus =
      view.qa?.passed === true && humanPassed && finalConfirmed ? "succeeded" : "draft";
    await writeRecipeState(userId, recipeRun.id, {
      status: finalStatus,
      ...(stage ? { stage } : {}),
      ok: true,
      message,
      error: "",
    });
    view.status = finalStatus;
    view.updated_at = new Date().toISOString();
    return { view, action, message };
  } catch (cause) {
    const error = translateCause(cause);
    await writeRecipeState(userId, recipeRun.id, {
      status: "failed",
      stage: stage ?? "qa",
      ok: false,
      message: error.message,
      error: error.message,
    }).catch(() => undefined);
    throw error;
  } finally {
    activeTasks.delete(taskId);
  }
}
