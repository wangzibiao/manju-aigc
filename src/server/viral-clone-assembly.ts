import { createHash } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";

import {
  ASSEMBLY_MAX_SECONDS,
  ASSEMBLY_MIN_SECONDS,
  ASSEMBLY_SHOT_SECONDS,
  VIRAL_CLONE_ASSEMBLY_RECIPE,
  VIRAL_CLONE_ASSEMBLY_VERSION,
  assemblyBlockers,
  type AssemblyShot,
  type AssemblyStatus,
  type ViralCloneAssemblyView,
} from "@/lib/viral-clone-assembly";
import { buildSrt, type AudioCue, type ViralCloneAudioView } from "@/lib/viral-clone-audio";
import type { ViralCloneShotVideoView } from "@/lib/viral-clone-shot-videos";
import { renderAssembly } from "@/server/assembly-media";
import { db } from "@/server/db";
import { runs } from "@/server/db/schema";
import { deleteStoredMedia, uploadToStorage } from "@/server/storage";
import {
  AudioError,
  getViralCloneAudio,
} from "@/server/viral-clone-audio";
import { ClonePlanError, getViralClonePlan } from "@/server/viral-clone-plan";
import {
  ShotVideoError,
  getViralCloneShotVideos,
} from "@/server/viral-clone-shot-videos";

const RUNNING_GUARD_MS = 10 * 60 * 1000;

export class AssemblyError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 413 | 422 | 502 | 503 | 504 = 400,
  ) {
    super(message);
    this.name = "AssemblyError";
  }
}

type AssemblyOutput = {
  task_id: number;
  plan_run_id: number;
  video_url: string;
  cover_url: string;
  subtitle_srt: string;
  duration_sec: number;
  size_bytes: number;
  width: number;
  height: number;
  fps: number;
  fingerprint: string;
  notes: string[];
  bgm_id: number | null;
  bgm_title: string;
  bgm_url: string;
  bgm_volume: number;
  error: string;
  assembled_at: string;
};

type AssemblyContext = {
  taskId: number;
  planRunId: number;
  productTitle: string;
  video: ViralCloneShotVideoView;
  audio: ViralCloneAudioView;
  shots: AssemblyShot[];
};

const activeRuns = new Set<number>();

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function outputOf(row: typeof runs.$inferSelect): AssemblyOutput {
  const raw = asRecord(row.output);
  return {
    task_id: Number(raw.task_id) || 0,
    plan_run_id: Number(raw.plan_run_id) || 0,
    video_url: asText(raw.video_url),
    cover_url: asText(raw.cover_url),
    subtitle_srt: asText(raw.subtitle_srt),
    duration_sec: Number(raw.duration_sec) || 0,
    size_bytes: Number(raw.size_bytes) || 0,
    width: Number(raw.width) || 0,
    height: Number(raw.height) || 0,
    fps: Number(raw.fps) || 0,
    fingerprint: asText(raw.fingerprint),
    notes: Array.isArray(raw.notes) ? raw.notes.map(asText).filter(Boolean) : [],
    bgm_id: Number(raw.bgm_id) > 0 ? Number(raw.bgm_id) : null,
    bgm_title: asText(raw.bgm_title),
    bgm_url: asText(raw.bgm_url),
    bgm_volume: Number.isFinite(Number(raw.bgm_volume)) ? Number(raw.bgm_volume) : 0,
    error: asText(raw.error),
    assembled_at: asText(raw.assembled_at),
  };
}

async function loadContext(userId: number, taskId: number): Promise<AssemblyContext> {
  let plan;
  try {
    plan = await getViralClonePlan(userId, taskId);
  } catch (cause) {
    if (cause instanceof ClonePlanError) throw new AssemblyError(cause.message, cause.status);
    throw cause;
  }
  if (!plan.saved || !plan.run_id) {
    throw new AssemblyError("请先保存改写方案，再合成成片", 409);
  }
  let video: ViralCloneShotVideoView;
  let audio: ViralCloneAudioView;
  try {
    [video, audio] = await Promise.all([
      getViralCloneShotVideos(userId, taskId),
      getViralCloneAudio(userId, taskId),
    ]);
  } catch (cause) {
    if (cause instanceof ShotVideoError || cause instanceof AudioError) {
      throw new AssemblyError(cause.message, cause.status);
    }
    throw cause;
  }
  if (video.plan_run_id !== plan.run_id || audio.plan_run_id !== plan.run_id) {
    throw new AssemblyError("逐镜视频或配音与当前改写方案不一致，请重新生成后再合成", 409);
  }
  const shots = composeShots(video, audio);
  return {
    taskId,
    planRunId: plan.run_id,
    productTitle: video.product_title,
    video,
    audio,
    shots,
  };
}

function clampCues(cues: AudioCue[], start: number, end: number): AudioCue[] {
  return cues
    .map((cue) => ({
      ...cue,
      start: round3(Math.min(Math.max(cue.start, start), end)),
      end: round3(Math.min(Math.max(cue.end, start), end)),
    }))
    .filter((cue) => cue.text && cue.end > cue.start + 0.01);
}

function composeShots(
  video: ViralCloneShotVideoView,
  audio: ViralCloneAudioView,
): AssemblyShot[] {
  const audioByIndex = new Map(audio.shots.map((shot) => [shot.index, shot]));
  return video.shots.map((shot) => {
    const voice = audioByIndex.get(shot.index);
    const start = (shot.index - 1) * ASSEMBLY_SHOT_SECONDS;
    const end = shot.index * ASSEMBLY_SHOT_SECONDS;
    const videoReady = shot.status === "succeeded" && Boolean(shot.video_url) && !shot.stale;
    const audioReady =
      voice?.status === "succeeded" && Boolean(voice.audio_url) && !voice.stale;
    let blocker = "";
    if (shot.stale) {
      blocker = `镜头 ${shot.index} 视频已过期（关键帧或分镜已修改），请重新生成`;
    } else if (shot.status !== "succeeded" || !shot.video_url) {
      blocker = `镜头 ${shot.index} 还没有可用视频`;
    } else if (voice?.stale) {
      blocker = `镜头 ${shot.index} 配音脚本已更新，请重新配音`;
    } else if (!voice || voice.status !== "succeeded" || !voice.audio_url) {
      blocker = `镜头 ${shot.index} 还没有完成配音`;
    }
    return {
      index: shot.index,
      start,
      end,
      shot_size: shot.shot_size,
      role: shot.role,
      video_url: shot.video_url,
      audio_url: voice?.audio_url ?? "",
      video_status: shot.status,
      audio_status: voice?.status ?? "pending",
      video_stale: shot.stale,
      audio_stale: Boolean(voice?.stale),
      overflow: Boolean(voice?.overflow),
      cues: clampCues(voice?.cues ?? [], start, end),
      ready: videoReady && audioReady,
      blocker,
    };
  });
}

function durationBlocker(count: number): string {
  const total = count * ASSEMBLY_SHOT_SECONDS;
  if (count < ASSEMBLY_MIN_SECONDS / ASSEMBLY_SHOT_SECONDS) {
    return `成片至少需要 ${ASSEMBLY_MIN_SECONDS / ASSEMBLY_SHOT_SECONDS} 个镜头（当前 ${count} 镜，${total} 秒），请先补足分镜`;
  }
  if (count > ASSEMBLY_MAX_SECONDS / ASSEMBLY_SHOT_SECONDS) {
    return `成片最多 ${ASSEMBLY_MAX_SECONDS / ASSEMBLY_SHOT_SECONDS} 个镜头（当前 ${count} 镜，${total} 秒），请精简分镜`;
  }
  return "";
}

function currentCues(shots: AssemblyShot[]): AudioCue[] {
  return shots
    .flatMap((shot) => shot.cues)
    .sort((a, b) => a.start - b.start || a.shot_index - b.shot_index || a.index - b.index);
}

function fingerprintOf(shots: AssemblyShot[], audio: ViralCloneAudioView): string {
  const payload = {
    version: VIRAL_CLONE_ASSEMBLY_VERSION,
    shots: shots.map((shot) => [
      shot.index,
      shot.video_url,
      shot.audio_url,
      shot.cues.map((cue) => [cue.start, cue.end, cue.text]),
    ]),
    bgm: audio.bgm ? [audio.bgm.id, audio.bgm.url, audio.bgm.volume] : null,
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function statusOf(value: unknown): AssemblyStatus {
  return value === "running" || value === "succeeded" || value === "failed" ? value : "idle";
}

function runUpdatedAt(row: typeof runs.$inferSelect | null): string | null {
  return row?.updateTime ? row.updateTime.toISOString() : null;
}

function assembleView(
  context: AssemblyContext,
  run: typeof runs.$inferSelect | null,
): ViralCloneAssemblyView {
  const output = run ? outputOf(run) : null;
  const cues = currentCues(context.shots);
  const fingerprint = fingerprintOf(context.shots, context.audio);
  const blockers = assemblyBlockers(context.shots);
  const duration = durationBlocker(context.shots.length);
  if (duration) blockers.unshift(duration);
  return {
    task_id: context.taskId,
    plan_run_id: context.planRunId,
    video_run_id: context.video.video_run_id,
    audio_run_id: context.audio.audio_run_id,
    assembly_run_id: run?.id ?? null,
    product_title: context.productTitle,
    shot_seconds: ASSEMBLY_SHOT_SECONDS,
    total_seconds: context.shots.length * ASSEMBLY_SHOT_SECONDS,
    status: statusOf(run?.status),
    video_url: output?.video_url ?? "",
    cover_url: output?.cover_url ?? "",
    subtitle_srt: output?.subtitle_srt || buildSrt(cues),
    duration_sec: output?.duration_sec ?? 0,
    size_bytes: output?.size_bytes ?? 0,
    width: output?.width ?? 0,
    height: output?.height ?? 0,
    fps: output?.fps ?? 0,
    stale: Boolean(output?.video_url) && output?.fingerprint !== fingerprint,
    notes: output?.notes ?? [],
    bgm_title: output?.bgm_title ?? context.audio.bgm?.title ?? "",
    bgm_volume: output?.bgm_volume ?? context.audio.bgm?.volume ?? 0,
    error: output?.error ?? "",
    shots: context.shots,
    ready_count: context.shots.filter((shot) => shot.ready).length,
    blocked_count: context.shots.length - context.shots.filter((shot) => shot.ready).length,
    blockers,
    assembled_at: output?.assembled_at || null,
    updated_at: runUpdatedAt(run),
  };
}

async function findAssemblyRun(
  userId: number,
  planRunId: number,
): Promise<typeof runs.$inferSelect | null> {
  const [row] = await db
    .select()
    .from(runs)
    .where(
      and(
        eq(runs.userId, userId),
        eq(runs.recipeKey, VIRAL_CLONE_ASSEMBLY_RECIPE),
        sql`${runs.inputs}->>'plan_run_id' = ${String(planRunId)}`,
      ),
    )
    .orderBy(desc(runs.updateTime), desc(runs.id))
    .limit(1);
  return row ?? null;
}

function initialOutput(context: AssemblyContext): AssemblyOutput {
  return {
    task_id: context.taskId,
    plan_run_id: context.planRunId,
    video_url: "",
    cover_url: "",
    subtitle_srt: buildSrt(currentCues(context.shots)),
    duration_sec: 0,
    size_bytes: 0,
    width: 0,
    height: 0,
    fps: 0,
    fingerprint: "",
    notes: [],
    bgm_id: null,
    bgm_title: "",
    bgm_url: "",
    bgm_volume: 0,
    error: "",
    assembled_at: "",
  };
}

async function ensureAssemblyRun(
  userId: number,
  context: AssemblyContext,
): Promise<typeof runs.$inferSelect> {
  const existing = await findAssemblyRun(userId, context.planRunId);
  if (existing) return existing;
  await db
    .insert(runs)
    .values({
      userId,
      kind: "tool",
      recipeKey: VIRAL_CLONE_ASSEMBLY_RECIPE,
      recipeVersion: VIRAL_CLONE_ASSEMBLY_VERSION,
      status: "draft",
      idempotencyKey: `viral-clone-assembly:${context.planRunId}`,
      inputs: {
        task_id: context.taskId,
        plan_run_id: context.planRunId,
        shot_seconds: ASSEMBLY_SHOT_SECONDS,
      },
      output: initialOutput(context),
      manifestSnapshot: {
        source: "viral_clone",
        plan_run_id: context.planRunId,
        shot_seconds: ASSEMBLY_SHOT_SECONDS,
        spec: {
          width: 720,
          height: 1280,
          fps: 30,
          video: "h264",
          audio: "aac",
          container: "mp4",
        },
      },
      updateTime: new Date(),
    })
    .onConflictDoNothing();
  const created = await findAssemblyRun(userId, context.planRunId);
  if (!created) throw new AssemblyError("成片 Run 创建失败", 400);
  return created;
}

async function saveRun(
  userId: number,
  runId: number,
  output: AssemblyOutput,
  status: "running" | "succeeded" | "failed",
): Promise<typeof runs.$inferSelect> {
  const [row] = await db
    .update(runs)
    .set({ output, status, updateTime: new Date() })
    .where(and(eq(runs.id, runId), eq(runs.userId, userId)))
    .returning();
  if (!row) throw new AssemblyError("成片 Run 不存在", 404);
  return row;
}

function errorOf(cause: unknown): string {
  if (cause instanceof AssemblyError) return cause.message;
  return cause instanceof Error ? cause.message.slice(0, 240) : "成片合成失败";
}

function statusFromCause(cause: unknown): AssemblyError["status"] {
  const status = (cause as { status?: number })?.status;
  if (
    status === 400 ||
    status === 404 ||
    status === 409 ||
    status === 413 ||
    status === 422 ||
    status === 502 ||
    status === 503 ||
    status === 504
  ) {
    return status;
  }
  return 502;
}

export async function getViralCloneAssembly(
  userId: number,
  taskId: number,
): Promise<ViralCloneAssemblyView> {
  const context = await loadContext(userId, taskId);
  const run = await findAssemblyRun(userId, context.planRunId);
  return assembleView(context, run);
}

export async function assembleViralCloneFilm(
  userId: number,
  taskId: number,
): Promise<{ view: ViralCloneAssemblyView; duration_sec: number; size_bytes: number }> {
  const context = await loadContext(userId, taskId);
  const blockers = assemblyBlockers(context.shots);
  const duration = durationBlocker(context.shots.length);
  if (duration) throw new AssemblyError(duration, 409);
  if (blockers.length) throw new AssemblyError(`暂时不能合成：${blockers.join("；")}`, 409);

  const run = await ensureAssemblyRun(userId, context);
  if (activeRuns.has(run.id)) throw new AssemblyError("成片正在合成，请稍候", 409);
  if (
    run.status === "running" &&
    Date.now() - run.updateTime.getTime() < RUNNING_GUARD_MS
  ) {
    throw new AssemblyError("成片正在合成，请稍候", 409);
  }

  activeRuns.add(run.id);
  const previous = outputOf(run);
  const cues = currentCues(context.shots);
  const fingerprint = fingerprintOf(context.shots, context.audio);
  const bgm = context.audio.bgm;
  await saveRun(
    userId,
    run.id,
    { ...previous, task_id: context.taskId, plan_run_id: context.planRunId, error: "" },
    "running",
  );

  try {
    const rendered = await renderAssembly({
      shots: context.shots.map((shot) => ({
        index: shot.index,
        video_url: shot.video_url,
        audio_url: shot.audio_url,
      })),
      cues,
      bgm: bgm ? { url: bgm.url, volume: bgm.volume } : null,
    });

    const storedVideo = await uploadToStorage(
      new File([new Uint8Array(rendered.video)], `viral-clone-${taskId}-${Date.now()}.mp4`, {
        type: "video/mp4",
      }),
      { folder: "viral-clone/assembly", userId, kind: "final" },
    );

    let coverUrl = "";
    if (rendered.cover?.byteLength) {
      try {
        const storedCover = await uploadToStorage(
          new File(
            [new Uint8Array(rendered.cover)],
            `viral-clone-${taskId}-cover-${Date.now()}.jpg`,
            { type: "image/jpeg" },
          ),
          { folder: "viral-clone/assembly", userId, kind: "final" },
        );
        coverUrl = storedCover.url;
      } catch (cause) {
        rendered.notes.push(
          `封面转存失败：${cause instanceof Error ? cause.message : "未知错误"}`,
        );
      }
    }

    const output: AssemblyOutput = {
      task_id: context.taskId,
      plan_run_id: context.planRunId,
      video_url: storedVideo.url,
      cover_url: coverUrl,
      subtitle_srt: buildSrt(cues),
      duration_sec: rendered.duration_sec,
      size_bytes: storedVideo.size,
      width: rendered.width,
      height: rendered.height,
      fps: rendered.fps,
      fingerprint,
      notes: rendered.notes,
      bgm_id: bgm?.id ?? null,
      bgm_title: bgm?.title ?? "",
      bgm_url: bgm?.url ?? "",
      bgm_volume: bgm?.volume ?? 0,
      error: "",
      assembled_at: new Date().toISOString(),
    };
    const saved = await saveRun(userId, run.id, output, "succeeded");

    if (previous.video_url && previous.video_url !== storedVideo.url) {
      await deleteStoredMedia(previous.video_url).catch(() => undefined);
    }
    if (previous.cover_url && previous.cover_url !== coverUrl) {
      await deleteStoredMedia(previous.cover_url).catch(() => undefined);
    }

    return {
      view: assembleView(context, saved),
      duration_sec: output.duration_sec,
      size_bytes: output.size_bytes,
    };
  } catch (cause) {
    const message = errorOf(cause);
    await saveRun(userId, run.id, { ...previous, error: message }, "failed").catch(
      () => undefined,
    );
    if (cause instanceof AssemblyError) throw cause;
    throw new AssemblyError(message, statusFromCause(cause));
  } finally {
    activeRuns.delete(run.id);
  }
}
