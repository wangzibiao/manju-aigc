import { and, desc, eq, sql } from "drizzle-orm";

import type { KeyframeShot } from "@/lib/viral-clone-keyframes";
import {
  SHOT_VIDEO_SECONDS,
  VIRAL_CLONE_SHOT_VIDEO_RECIPE,
  VIRAL_CLONE_SHOT_VIDEO_TASK_RECIPE,
  VIRAL_CLONE_SHOT_VIDEO_VERSION,
  buildShotVideoPrompt,
  shotVideoSnapshot,
  type ShotVideoSnapshot,
  type ShotVideoStatus,
  type ViralCloneShotVideoView,
} from "@/lib/viral-clone-shot-videos";
import { createGeneration, getGenerationStatus } from "@/server/creations";
import { db } from "@/server/db";
import { runs } from "@/server/db/schema";
import { KeyframeError, getViralCloneKeyframes } from "@/server/viral-clone-keyframes";
import { loadBillingPoints } from "@/server/workflow-billing";

const TERMINAL_STATES = new Set(["succeeded", "failed", "canceled", "expired"]);

export class ShotVideoError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
    this.name = "ShotVideoError";
  }
}

type StoredShot = ShotVideoSnapshot & {
  prompt: string;
  keyframe_url: string;
  keyframe_task_id: number | null;
  status: ShotVideoStatus;
  task_id: number | null;
  video_url: string;
  provider: string;
  error: string;
  at: number;
};

type VideoOutput = {
  task_id: number;
  plan_run_id: number;
  keyframe_run_id: number;
  product_id: number;
  product_title: string;
  points_per_video: number;
  duration_seconds: number;
  provider: string;
  shots: StoredShot[];
};

type VideoContext = {
  taskId: number;
  planRunId: number;
  keyframeRunId: number;
  productId: number;
  productTitle: string;
  sellingPoints: string[];
  shots: KeyframeShot[];
  pointsPerVideo: number;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function statusOf(value: unknown): ShotVideoStatus {
  return value === "generating" || value === "succeeded" || value === "failed"
    ? value
    : "pending";
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

function shotFromStored(value: unknown): StoredShot | null {
  const raw = asRecord(value);
  const index = Number(raw.index);
  if (!Number.isSafeInteger(index) || index <= 0) return null;
  return {
    index,
    start: Number(raw.start) || 0,
    end: Number(raw.end) || 0,
    shot_size: typeof raw.shot_size === "string" ? raw.shot_size : "",
    role: typeof raw.role === "string" ? raw.role : "",
    visual: typeof raw.visual === "string" ? raw.visual : "",
    script: typeof raw.script === "string" ? raw.script : "",
    text_overlay: typeof raw.text_overlay === "string" ? raw.text_overlay : "",
    prompt: typeof raw.prompt === "string" ? raw.prompt : "",
    keyframe_url: typeof raw.keyframe_url === "string" ? raw.keyframe_url : "",
    keyframe_task_id:
      Number.isSafeInteger(Number(raw.keyframe_task_id)) && Number(raw.keyframe_task_id) > 0
        ? Number(raw.keyframe_task_id)
        : null,
    status: statusOf(raw.status),
    task_id:
      Number.isSafeInteger(Number(raw.task_id)) && Number(raw.task_id) > 0
        ? Number(raw.task_id)
        : null,
    video_url: typeof raw.video_url === "string" ? raw.video_url : "",
    provider: typeof raw.provider === "string" ? raw.provider : "",
    error: typeof raw.error === "string" ? raw.error : "",
    at: Number.isFinite(Number(raw.at)) ? Number(raw.at) : 0,
  };
}

function outputOf(row: typeof runs.$inferSelect): VideoOutput {
  const raw = asRecord(row.output);
  return {
    task_id: Number(raw.task_id) || 0,
    plan_run_id: Number(raw.plan_run_id) || 0,
    keyframe_run_id: Number(raw.keyframe_run_id) || 0,
    product_id: Number(raw.product_id) || 0,
    product_title: typeof raw.product_title === "string" ? raw.product_title : "",
    points_per_video: Number(raw.points_per_video) || 0,
    duration_seconds: Number(raw.duration_seconds) || SHOT_VIDEO_SECONDS,
    provider: typeof raw.provider === "string" ? raw.provider : "",
    shots: Array.isArray(raw.shots)
      ? raw.shots
          .map(shotFromStored)
          .filter((item): item is StoredShot => Boolean(item))
      : [],
  };
}

function promptFor(context: VideoContext, shot: KeyframeShot): string {
  return buildShotVideoPrompt({
    shot,
    productTitle: context.productTitle,
    sellingPoints: context.sellingPoints,
  });
}

function storedShot(
  context: VideoContext,
  shot: KeyframeShot,
  previous?: StoredShot,
): StoredShot {
  return {
    ...shotVideoSnapshot(shot),
    prompt: promptFor(context, shot),
    keyframe_url: previous?.task_id ? previous.keyframe_url : shot.keyframe_url,
    keyframe_task_id: previous?.task_id ? previous.keyframe_task_id : shot.selected_task_id,
    status: previous?.status ?? "pending",
    task_id: previous?.task_id ?? null,
    video_url: previous?.video_url ?? "",
    provider: previous?.provider ?? "",
    error: previous?.error ?? "",
    at: previous?.at ?? 0,
  };
}

async function loadContext(userId: number, taskId: number): Promise<VideoContext> {
  let keyframes;
  try {
    keyframes = await getViralCloneKeyframes(userId, taskId);
  } catch (cause) {
    if (cause instanceof KeyframeError) throw new ShotVideoError(cause.message, cause.status);
    throw cause;
  }
  if (!keyframes.product) throw new ShotVideoError("请先在改写方案中绑定商品", 409);
  const points = await loadBillingPoints();
  return {
    taskId,
    planRunId: keyframes.plan_run_id,
    keyframeRunId: keyframes.keyframe_run_id ?? 0,
    productId: keyframes.product.id,
    productTitle: keyframes.product.title,
    sellingPoints: keyframes.product.selling_points,
    shots: keyframes.shots,
    pointsPerVideo: Math.max(0, Math.round(points.get("video_generate") ?? 60)),
  };
}

async function findVideoRun(
  userId: number,
  planRunId: number,
): Promise<typeof runs.$inferSelect | null> {
  const [row] = await db
    .select()
    .from(runs)
    .where(
      and(
        eq(runs.userId, userId),
        eq(runs.recipeKey, VIRAL_CLONE_SHOT_VIDEO_RECIPE),
        sql`${runs.inputs}->>'plan_run_id' = ${String(planRunId)}`,
      ),
    )
    .orderBy(desc(runs.updateTime), desc(runs.id))
    .limit(1);
  return row ?? null;
}

function initialOutput(context: VideoContext): VideoOutput {
  return {
    task_id: context.taskId,
    plan_run_id: context.planRunId,
    keyframe_run_id: context.keyframeRunId,
    product_id: context.productId,
    product_title: context.productTitle,
    points_per_video: context.pointsPerVideo,
    duration_seconds: SHOT_VIDEO_SECONDS,
    provider: "",
    shots: context.shots.map((shot) => storedShot(context, shot)),
  };
}

async function ensureVideoRun(
  userId: number,
  context: VideoContext,
): Promise<typeof runs.$inferSelect> {
  const existing = await findVideoRun(userId, context.planRunId);
  if (existing) return existing;
  await db
    .insert(runs)
    .values({
      userId,
      kind: "tool",
      recipeKey: VIRAL_CLONE_SHOT_VIDEO_RECIPE,
      recipeVersion: VIRAL_CLONE_SHOT_VIDEO_VERSION,
      productId: context.productId,
      status: "draft",
      idempotencyKey: `shot-videos:${context.planRunId}`,
      inputs: {
        task_id: context.taskId,
        plan_run_id: context.planRunId,
        keyframe_run_id: context.keyframeRunId,
        product_id: context.productId,
        duration_seconds: SHOT_VIDEO_SECONDS,
      },
      output: initialOutput(context),
      manifestSnapshot: {
        source: "viral_clone",
        plan_run_id: context.planRunId,
        keyframe_run_id: context.keyframeRunId,
        product: {
          id: context.productId,
          title: context.productTitle,
          selling_points: context.sellingPoints,
        },
      },
      updateTime: new Date(),
    })
    .onConflictDoNothing();
  const created = await findVideoRun(userId, context.planRunId);
  if (!created) throw new ShotVideoError("逐镜视频 Run 创建失败", 400);
  return created;
}

function mergeRunShots(context: VideoContext, output: VideoOutput): StoredShot[] {
  const previous = new Map(output.shots.map((shot) => [shot.index, shot]));
  return context.shots.map((shot) => storedShot(context, shot, previous.get(shot.index)));
}

function runStatus(shots: StoredShot[]): string {
  if (shots.some((shot) => shot.status === "generating")) return "running";
  if (shots.some((shot) => shot.status === "succeeded")) return "succeeded";
  if (shots.length && shots.every((shot) => shot.status === "failed")) return "failed";
  return "draft";
}

async function saveRunOutput(
  userId: number,
  runId: number,
  output: VideoOutput,
  shots: StoredShot[],
) {
  const [row] = await db
    .update(runs)
    .set({
      output: { ...output, shots },
      status: runStatus(shots),
      updateTime: new Date(),
    })
    .where(and(eq(runs.id, runId), eq(runs.userId, userId)))
    .returning();
  if (!row) throw new ShotVideoError("逐镜视频 Run 不存在", 404);
  return row;
}

function assembleView(
  context: VideoContext,
  run: typeof runs.$inferSelect | null,
): ViralCloneShotVideoView {
  const output = run ? outputOf(run) : initialOutput(context);
  const saved = new Map(output.shots.map((shot) => [shot.index, shot]));
  const shots = context.shots.map((shot) => {
    const stored = saved.get(shot.index);
    const keyframeUrl = isHttpUrl(shot.keyframe_url) ? shot.keyframe_url : "";
    const changed =
      Boolean(stored?.task_id) &&
      (stored?.keyframe_url !== shot.keyframe_url || shot.stale);
    return {
      ...shotVideoSnapshot(shot),
      prompt: promptFor(context, shot),
      keyframe_url: keyframeUrl,
      keyframe_ready: Boolean(keyframeUrl),
      status: stored?.status ?? "pending",
      task_id: stored?.task_id ?? null,
      video_url: stored?.video_url ?? "",
      provider: stored?.provider || output.provider,
      error: stored?.error ?? "",
      at: stored?.at ?? 0,
      stale: changed,
    };
  });
  return {
    task_id: context.taskId,
    plan_run_id: context.planRunId,
    keyframe_run_id: context.keyframeRunId || null,
    video_run_id: run?.id ?? null,
    product_title: context.productTitle,
    points_per_video: context.pointsPerVideo,
    duration_seconds: SHOT_VIDEO_SECONDS,
    provider: output.provider,
    shots,
    ready_count: shots.filter((shot) => shot.status === "succeeded").length,
    generating_count: shots.filter((shot) => shot.status === "generating").length,
    failed_count: shots.filter((shot) => shot.status === "failed").length,
    updated_at: run?.updateTime ? run.updateTime.toISOString() : null,
  };
}

export async function getViralCloneShotVideos(
  userId: number,
  taskId: number,
): Promise<ViralCloneShotVideoView> {
  const context = await loadContext(userId, taskId);
  const run = await findVideoRun(userId, context.planRunId);
  return assembleView(context, run);
}

async function submitShot(
  userId: number,
  context: VideoContext,
  runId: number,
  provider: string,
  shot: KeyframeShot,
  force: boolean,
): Promise<{ submitted: boolean; error: string }> {
  const run = await findVideoRun(userId, context.planRunId);
  if (!run || run.id !== runId) throw new ShotVideoError("逐镜视频 Run 不存在", 404);
  const output = outputOf(run);
  const shots = mergeRunShots(context, output);
  const target = shots.find((item) => item.index === shot.index);
  if (!target) throw new ShotVideoError("镜头不在当前改写方案中", 404);
  const keyframeUrl = shot.keyframe_url;
  if (!isHttpUrl(keyframeUrl)) {
    throw new ShotVideoError(
      `镜头 ${shot.index} 还没有可用关键帧，请先在关键帧页生成并选用`,
      409,
    );
  }
  if (target.status === "generating" && !force) {
    throw new ShotVideoError("该镜头视频正在生成，请稍候", 409);
  }

  const now = Math.floor(Date.now() / 1000);
  try {
    const task = await createGeneration(userId, {
      type: "video",
      provider,
      prompt: promptFor(context, shot),
      referenceUrls: [keyframeUrl],
      options: {
        product_id: context.productId,
        recipe_key: VIRAL_CLONE_SHOT_VIDEO_TASK_RECIPE,
        video_run_id: runId,
        plan_run_id: context.planRunId,
        keyframe_run_id: context.keyframeRunId,
        shot_index: shot.index,
        duration: String(SHOT_VIDEO_SECONDS),
        aspect_ratio: "9:16",
        resolution: "720p",
        count: "1",
        provider,
      },
      billing:
        context.pointsPerVideo > 0
          ? {
              points: context.pointsPerVideo,
              scene: "video_generate",
              remark: `逐镜视频 · 镜头 ${shot.index}`,
            }
          : undefined,
    });
    const state = typeof task.state === "string" ? task.state : "running";
    const url = Array.isArray(task.assets) ? task.assets[0]?.url ?? "" : "";
    target.task_id = task.id;
    target.keyframe_url = keyframeUrl;
    target.keyframe_task_id = shot.selected_task_id;
    target.provider = provider;
    target.at = now;
    if (state === "succeeded" && url) {
      target.status = "succeeded";
      target.video_url = url;
      target.error = "";
    } else if (state === "succeeded") {
      target.status = "failed";
      target.error = "生成完成但没有返回视频地址，请重试或更换服务商";
    } else if (state === "failed" || state === "canceled" || state === "expired") {
      target.status = "failed";
      target.error =
        typeof task.message === "string" && task.message ? task.message : "视频提交失败，可重试";
    } else {
      target.status = "generating";
      target.error = "";
    }
    output.provider = provider;
    await saveRunOutput(userId, runId, output, shots);
    return { submitted: true, error: target.error };
  } catch (cause) {
    const message = cause instanceof Error ? cause.message.slice(0, 200) : "视频提交失败";
    target.task_id = null;
    target.status = "failed";
    target.provider = provider;
    target.at = now;
    target.error = message;
    output.provider = provider;
    await saveRunOutput(userId, runId, output, shots);
    return { submitted: false, error: message };
  }
}

export async function generateViralCloneShotVideos(
  userId: number,
  taskId: number,
  input: {
    shot_index?: unknown;
    missing?: unknown;
    force?: unknown;
    provider?: unknown;
  } = {},
): Promise<{
  view: ViralCloneShotVideoView;
  generated_shots: number;
  submitted_tasks: number;
  points: number;
}> {
  const provider = typeof input.provider === "string" ? input.provider.trim() : "";
  if (!provider) throw new ShotVideoError("请选择视频生成服务商", 400);
  const context = await loadContext(userId, taskId);
  const run = await ensureVideoRun(userId, context);
  const current = outputOf(run);
  const shots = mergeRunShots(context, current);
  const shotIndex = Number(input.shot_index);
  const hasShotIndex = Number.isSafeInteger(shotIndex) && shotIndex > 0;
  const force = input.force === true;
  let targets: KeyframeShot[];
  if (hasShotIndex) {
    const target = context.shots.find((shot) => shot.index === shotIndex);
    if (!target) throw new ShotVideoError("镜头不在当前改写方案中", 404);
    targets = [target];
  } else if (input.missing === true) {
    targets = context.shots.filter((shot) => {
      const stored = shots.find((item) => item.index === shot.index);
      return !stored?.task_id && stored?.status !== "generating";
    });
  } else {
    throw new ShotVideoError("请选择要生成的镜头", 400);
  }
  if (!targets.length) {
    return {
      view: assembleView(context, await findVideoRun(userId, context.planRunId)),
      generated_shots: 0,
      submitted_tasks: 0,
      points: 0,
    };
  }

  const unavailable = targets.filter((shot) => !isHttpUrl(shot.keyframe_url));
  if (unavailable.length) {
    throw new ShotVideoError(
      `镜头 ${unavailable.map((shot) => shot.index).join("、")} 还没有可用关键帧，请先在关键帧页生成并选用`,
      409,
    );
  }

  let generated = 0;
  let submitted = 0;
  for (const shot of targets) {
    const result = await submitShot(userId, context, run.id, provider, shot, force);
    generated += 1;
    if (result.submitted) submitted += 1;
  }
  const latest = await findVideoRun(userId, context.planRunId);
  return {
    view: assembleView(context, latest),
    generated_shots: generated,
    submitted_tasks: submitted,
    points: submitted * context.pointsPerVideo,
  };
}

export async function refreshViralCloneShotVideos(
  userId: number,
  taskId: number,
): Promise<ViralCloneShotVideoView> {
  const context = await loadContext(userId, taskId);
  const run = await findVideoRun(userId, context.planRunId);
  if (!run) return assembleView(context, null);
  const output = outputOf(run);
  const shots = mergeRunShots(context, output);
  let changed = false;

  for (const shot of shots) {
    if (shot.status !== "generating" || !shot.task_id) continue;
    try {
      const task = await getGenerationStatus(userId, "video", String(shot.task_id));
      const url = Array.isArray(task.assets) ? task.assets[0]?.url ?? "" : "";
      const state = typeof task.state === "string" ? task.state : "running";
      let next: ShotVideoStatus = "generating";
      let error = "";
      if (state === "succeeded") {
        if (url) {
          next = "succeeded";
        } else {
          next = "failed";
          error = "生成完成但没有返回视频地址，请重试或更换服务商";
        }
      } else if (TERMINAL_STATES.has(state)) {
        next = "failed";
        error =
          typeof task.message === "string" && task.message
            ? task.message
            : "视频生成失败，可重试";
      }
      if (next !== shot.status || (url && url !== shot.video_url) || error !== shot.error) {
        changed = true;
      }
      shot.status = next;
      if (url) shot.video_url = url;
      shot.error = error;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message.slice(0, 200) : "查询生成状态失败";
      if (shot.error !== message) changed = true;
      shot.error = message;
    }
  }

  if (changed) await saveRunOutput(userId, run.id, output, shots);
  return assembleView(context, await findVideoRun(userId, context.planRunId));
}
