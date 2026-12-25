import { and, desc, eq, sql } from "drizzle-orm";

import {
  SHOT_AUDIO_SECONDS,
  VIRAL_CLONE_AUDIO_RECIPE,
  VIRAL_CLONE_AUDIO_VERSION,
  audioShotSnapshot,
  buildCueTimeline,
  buildSrt,
  estimateSpeechSeconds,
  splitSubtitleSentences,
  voiceoverTextOf,
  type AudioCue,
  type AudioShotStatus,
  type BgmSelection,
  type BgmTrack,
  type ViralCloneAudioView,
} from "@/lib/viral-clone-audio";
import type { ViralClonePlanShot } from "@/lib/viral-clone-plan";
import { resolveToolBilling } from "@/server/billing-points";
import { db } from "@/server/db";
import { assets, runs } from "@/server/db/schema";
import { PlatformError } from "@/server/platform-error";
import { chargeTool, refundToolCharge, settleToolCharge } from "@/server/tool-billing";
import {
  findTtsConfig,
  listTtsProviders,
  probeAudioSeconds,
  storeSpeech,
  synthesizeSpeech,
  TtsError,
} from "@/server/tts";
import { ClonePlanError, getViralClonePlan } from "@/server/viral-clone-plan";

const MAX_BGM_TRACKS = 50;

export class AudioError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 502 = 400,
  ) {
    super(message);
    this.name = "AudioError";
  }
}

type StoredAudioShot = ReturnType<typeof audioShotSnapshot> & {
  text: string;
  status: AudioShotStatus;
  audio_url: string;
  audio_duration_sec: number;
  duration_source: "audio" | "estimated" | "";
  provider: string;
  voice: string;
  error: string;
  at: number;
  cues: AudioCue[];
};

type AudioOutput = {
  task_id: number;
  plan_run_id: number;
  shot_seconds: number;
  bgm_id: number | null;
  bgm_title: string;
  bgm_url: string;
  bgm_volume: number;
  shots: StoredAudioShot[];
};

type AudioContext = {
  taskId: number;
  planRunId: number;
  shots: ViralClonePlanShot[];
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function statusOf(value: unknown): AudioShotStatus {
  return value === "succeeded" || value === "failed" ? value : "pending";
}

function durationSourceOf(value: unknown): "audio" | "estimated" | "" {
  return value === "audio" || value === "estimated" ? value : "";
}

function cueOf(value: unknown): AudioCue | null {
  const raw = asRecord(value);
  const index = Number(raw.index);
  const shotIndex = Number(raw.shot_index);
  const start = Number(raw.start);
  const end = Number(raw.end);
  const text = asText(raw.text);
  if (!Number.isSafeInteger(index) || index <= 0) return null;
  if (!Number.isSafeInteger(shotIndex) || shotIndex <= 0) return null;
  if (!Number.isFinite(start) || !Number.isFinite(end) || !text) return null;
  return { shot_index: shotIndex, index, start, end, text };
}

function shotOf(value: unknown): StoredAudioShot | null {
  const raw = asRecord(value);
  const index = Number(raw.index);
  if (!Number.isSafeInteger(index) || index <= 0) return null;
  return {
    index,
    start: Number(raw.start) || 0,
    end: Number(raw.end) || 0,
    shot_size: asText(raw.shot_size),
    role: asText(raw.role),
    visual: asText(raw.visual),
    script: asText(raw.script),
    text: asText(raw.text),
    status: statusOf(raw.status),
    audio_url: asText(raw.audio_url),
    audio_duration_sec: Number(raw.audio_duration_sec) || 0,
    duration_source: durationSourceOf(raw.duration_source),
    provider: asText(raw.provider),
    voice: asText(raw.voice),
    error: asText(raw.error),
    at: Number(raw.at) || 0,
    cues: Array.isArray(raw.cues)
      ? raw.cues.map(cueOf).filter((item): item is AudioCue => Boolean(item))
      : [],
  };
}

function outputOf(row: typeof runs.$inferSelect): AudioOutput {
  const raw = asRecord(row.output);
  return {
    task_id: Number(raw.task_id) || 0,
    plan_run_id: Number(raw.plan_run_id) || 0,
    shot_seconds: Number(raw.shot_seconds) || SHOT_AUDIO_SECONDS,
    bgm_id: Number(raw.bgm_id) > 0 ? Number(raw.bgm_id) : null,
    bgm_title: asText(raw.bgm_title),
    bgm_url: asText(raw.bgm_url),
    bgm_volume: Number.isFinite(Number(raw.bgm_volume)) ? Number(raw.bgm_volume) : 30,
    shots: Array.isArray(raw.shots)
      ? raw.shots.map(shotOf).filter((item): item is StoredAudioShot => Boolean(item))
      : [],
  };
}

async function loadContext(userId: number, taskId: number): Promise<AudioContext> {
  let plan;
  try {
    plan = await getViralClonePlan(userId, taskId);
  } catch (cause) {
    if (cause instanceof ClonePlanError) throw new AudioError(cause.message, cause.status);
    throw cause;
  }
  if (!plan.saved || !plan.run_id) {
    throw new AudioError("请先保存改写方案，再生成配音与字幕", 409);
  }
  return {
    taskId,
    planRunId: plan.run_id,
    shots: plan.plan.shots,
  };
}

async function findAudioRun(
  userId: number,
  planRunId: number,
): Promise<typeof runs.$inferSelect | null> {
  const [row] = await db
    .select()
    .from(runs)
    .where(
      and(
        eq(runs.userId, userId),
        eq(runs.recipeKey, VIRAL_CLONE_AUDIO_RECIPE),
        sql`${runs.inputs}->>'plan_run_id' = ${String(planRunId)}`,
      ),
    )
    .orderBy(desc(runs.updateTime), desc(runs.id))
    .limit(1);
  return row ?? null;
}

function initialOutput(context: AudioContext): AudioOutput {
  return {
    task_id: context.taskId,
    plan_run_id: context.planRunId,
    shot_seconds: SHOT_AUDIO_SECONDS,
    bgm_id: null,
    bgm_title: "",
    bgm_url: "",
    bgm_volume: 30,
    shots: context.shots.map((shot) => ({
      ...audioShotSnapshot(shot),
      text: voiceoverTextOf(shot),
      status: "pending",
      audio_url: "",
      audio_duration_sec: 0,
      duration_source: "",
      provider: "",
      voice: "",
      error: "",
      at: 0,
      cues: [],
    })),
  };
}

async function ensureAudioRun(
  userId: number,
  context: AudioContext,
): Promise<typeof runs.$inferSelect> {
  const existing = await findAudioRun(userId, context.planRunId);
  if (existing) return existing;
  await db
    .insert(runs)
    .values({
      userId,
      kind: "tool",
      recipeKey: VIRAL_CLONE_AUDIO_RECIPE,
      recipeVersion: VIRAL_CLONE_AUDIO_VERSION,
      status: "draft",
      idempotencyKey: `viral-clone-audio:${context.planRunId}`,
      inputs: {
        task_id: context.taskId,
        plan_run_id: context.planRunId,
        shot_seconds: SHOT_AUDIO_SECONDS,
      },
      output: initialOutput(context),
      manifestSnapshot: {
        source: "viral_clone",
        plan_run_id: context.planRunId,
        shot_seconds: SHOT_AUDIO_SECONDS,
      },
      updateTime: new Date(),
    })
    .onConflictDoNothing();
  const created = await findAudioRun(userId, context.planRunId);
  if (!created) throw new AudioError("配音 Run 创建失败", 400);
  return created;
}

function mergeStored(context: AudioContext, output: AudioOutput): StoredAudioShot[] {
  const previous = new Map(output.shots.map((shot) => [shot.index, shot]));
  return context.shots.map((shot) => {
    const prev = previous.get(shot.index);
    if (!prev) {
      return {
        ...audioShotSnapshot(shot),
        text: voiceoverTextOf(shot),
        status: "pending",
        audio_url: "",
        audio_duration_sec: 0,
        duration_source: "",
        provider: "",
        voice: "",
        error: "",
        at: 0,
        cues: [],
      };
    }
    return { ...prev, ...audioShotSnapshot(shot) };
  });
}

function runStatus(shots: StoredAudioShot[]): string {
  if (shots.length && shots.every((shot) => shot.status === "succeeded")) return "succeeded";
  if (shots.length && shots.every((shot) => shot.status === "failed")) return "failed";
  return "draft";
}

async function saveRunOutput(
  userId: number,
  runId: number,
  output: AudioOutput,
  shots: StoredAudioShot[],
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
  if (!row) throw new AudioError("配音 Run 不存在", 404);
  return row;
}

function bgmRecord(meta: unknown): Record<string, unknown> {
  return asRecord(meta);
}

function bgmOfRow(row: typeof assets.$inferSelect): BgmTrack | null {
  const meta = bgmRecord(row.meta);
  if (asText(meta.status) === "disabled") return null;
  const url = asText(row.url) || asText(row.localUrl);
  if (!url) return null;
  return {
    id: row.id,
    title: asText(meta.title) || "未命名音乐",
    url,
    category: asText(meta.category) || "BGM",
    tags: Array.isArray(meta.tags)
      ? meta.tags.map(asText).filter(Boolean).slice(0, 8)
      : [],
  };
}

async function listBgmTracks(): Promise<BgmTrack[]> {
  const rows = await db
    .select()
    .from(assets)
    .where(and(eq(assets.source, "public"), eq(assets.type, "audio")))
    .orderBy(desc(assets.createTime))
    .limit(200);
  return rows
    .map(bgmOfRow)
    .filter((item): item is BgmTrack => Boolean(item))
    .sort((a, b) => a.title.localeCompare(b.title, "zh-CN"))
    .slice(0, MAX_BGM_TRACKS);
}

async function findBgmTrack(id: number): Promise<BgmTrack | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const [row] = await db
    .select()
    .from(assets)
    .where(and(eq(assets.id, id), eq(assets.source, "public"), eq(assets.type, "audio")))
    .limit(1);
  return row ? bgmOfRow(row) : null;
}

function assembleView(
  context: AudioContext,
  run: typeof runs.$inferSelect | null,
  providers: Awaited<ReturnType<typeof listTtsProviders>>,
  bgmOptions: BgmTrack[],
): ViralCloneAudioView {
  const output = run ? outputOf(run) : initialOutput(context);
  const saved = new Map(output.shots.map((shot) => [shot.index, shot]));
  const shots = context.shots.map((shot) => {
    const prev = saved.get(shot.index);
    const text = voiceoverTextOf(shot);
    const cues = prev?.cues ?? [];
    const audioDuration = prev?.audio_duration_sec ?? 0;
    return {
      ...audioShotSnapshot(shot),
      start: (shot.index - 1) * SHOT_AUDIO_SECONDS,
      end: shot.index * SHOT_AUDIO_SECONDS,
      text,
      status: prev?.status ?? "pending",
      audio_url: prev?.audio_url ?? "",
      audio_duration_sec: audioDuration,
      duration_source: prev?.duration_source ?? "",
      provider: prev?.provider ?? "",
      voice: prev?.voice ?? "",
      error: prev?.error ?? "",
      at: prev?.at ?? 0,
      stale: Boolean(prev?.at) && prev?.text !== text,
      overflow: audioDuration > SHOT_AUDIO_SECONDS + 0.05,
      cues,
    };
  });
  const cues = shots
    .flatMap((shot) => shot.cues)
    .sort((a, b) => a.start - b.start || a.shot_index - b.shot_index || a.index - b.index);
  const bgm: BgmSelection | null = output.bgm_id
    ? {
        id: output.bgm_id,
        title: output.bgm_title,
        url: output.bgm_url,
        volume: output.bgm_volume,
      }
    : null;
  return {
    task_id: context.taskId,
    plan_run_id: context.planRunId,
    audio_run_id: run?.id ?? null,
    shot_seconds: SHOT_AUDIO_SECONDS,
    providers,
    bgm_options: bgmOptions,
    bgm,
    shots,
    cues,
    subtitle_srt: buildSrt(cues),
    ready_count: shots.filter((shot) => shot.status === "succeeded" && shot.audio_url).length,
    failed_count: shots.filter((shot) => shot.status === "failed").length,
    cue_count: cues.length,
    total_seconds: shots.reduce(
      (sum, shot) => sum + (shot.status === "succeeded" ? shot.audio_duration_sec : 0),
      0,
    ),
    updated_at: run?.updateTime ? run.updateTime.toISOString() : null,
  };
}

async function viewOf(
  userId: number,
  context: AudioContext,
  run?: typeof runs.$inferSelect | null,
): Promise<ViralCloneAudioView> {
  const [providers, bgmOptions, current] = await Promise.all([
    listTtsProviders(),
    listBgmTracks(),
    run === undefined ? findAudioRun(userId, context.planRunId) : Promise.resolve(run),
  ]);
  return assembleView(context, current, providers, bgmOptions);
}

export async function getViralCloneAudio(
  userId: number,
  taskId: number,
): Promise<ViralCloneAudioView> {
  const context = await loadContext(userId, taskId);
  return viewOf(userId, context);
}

function errorMessageOf(cause: unknown): string {
  if (cause instanceof TtsError) return cause.message;
  if (cause instanceof AudioError) return cause.message;
  return cause instanceof Error ? cause.message.slice(0, 200) : "配音生成失败";
}

export async function generateViralCloneAudio(
  userId: number,
  taskId: number,
  input: {
    shot_index?: unknown;
    missing?: unknown;
    provider?: unknown;
    voice?: unknown;
  } = {},
): Promise<{
  view: ViralCloneAudioView;
  generated_shots: number;
  succeeded_shots: number;
  failed_shots: number;
  cue_count: number;
}> {
  const provider = typeof input.provider === "string" ? input.provider.trim() : "";
  if (!provider) throw new AudioError("请选择语音合成服务商", 400);
  const requestedVoice = typeof input.voice === "string" ? input.voice.trim() : "";
  let tts;
  try {
    tts = await findTtsConfig(provider);
  } catch (cause) {
    if (cause instanceof TtsError) throw new AudioError(cause.message, cause.status);
    throw cause;
  }

  const context = await loadContext(userId, taskId);
  const run = await ensureAudioRun(userId, context);
  const output = outputOf(run);
  const shots = mergeStored(context, output);
  const shotIndex = Number(input.shot_index);
  const hasShotIndex = Number.isSafeInteger(shotIndex) && shotIndex > 0;
  let targets: ViralClonePlanShot[];
  if (hasShotIndex) {
    const target = context.shots.find((shot) => shot.index === shotIndex);
    if (!target) throw new AudioError("镜头不在当前改写方案中", 404);
    targets = [target];
  } else if (input.missing === true) {
    targets = context.shots.filter((shot) => {
      const stored = shots.find((item) => item.index === shot.index);
      const stale = Boolean(stored?.at) && stored?.text !== voiceoverTextOf(shot);
      return !stored?.audio_url || stale || stored.status === "failed";
    });
  } else {
    throw new AudioError("请选择要生成配音的镜头", 400);
  }

  if (!targets.length) {
    return {
      view: await viewOf(userId, context, await findAudioRun(userId, context.planRunId)),
      generated_shots: 0,
      succeeded_shots: 0,
      failed_shots: 0,
      cue_count: 0,
    };
  }

  const empty = targets.filter((shot) => !voiceoverTextOf(shot));
  if (empty.length) {
    throw new AudioError(
      `镜头 ${empty.map((shot) => shot.index).join("、")} 还没有口播脚本，请先在改写方案中填写`,
      409,
    );
  }

  const billing = await resolveToolBilling("tts_generate");
  let succeeded = 0;
  let failed = 0;
  for (const shot of targets) {
    const text = voiceoverTextOf(shot);
    const target = shots.find((item) => item.index === shot.index);
    if (!target) throw new AudioError("镜头不在当前配音方案中", 404);
    const now = Math.floor(Date.now() / 1000);
    let charge: Awaited<ReturnType<typeof chargeTool>> = null;
    try {
      charge = await chargeTool({
        userId,
        billing,
        refType: "reverse_task",
        refId: String(taskId),
        remark: `爆款复刻配音 · 镜头 ${shot.index}`,
      });
      const speech = await synthesizeSpeech({
        config: tts.config,
        text,
        voice: requestedVoice || tts.voice,
        speed: tts.speed,
      });
      const probed = await probeAudioSeconds(speech.buffer, speech.mime);
      const duration = probed && probed > 0 ? probed : estimateSpeechSeconds(text, tts.speed);
      const source = probed && probed > 0 ? "audio" : "estimated";
      const cues = buildCueTimeline({
        shotIndex: shot.index,
        startSec: (shot.index - 1) * SHOT_AUDIO_SECONDS,
        durationSec: duration,
        sentences: splitSubtitleSentences(text),
      });
      const audioUrl = await storeSpeech(userId, speech.buffer, speech.mime, shot.index);
      target.text = text;
      target.status = "succeeded";
      target.audio_url = audioUrl;
      target.audio_duration_sec = Math.round(duration * 1000) / 1000;
      target.duration_source = source;
      target.provider = provider;
      target.voice = speech.voice;
      target.error = "";
      target.at = now;
      target.cues = cues;
      await settleToolCharge(charge);
      succeeded += 1;
    } catch (cause) {
      await refundToolCharge(charge, errorMessageOf(cause));
      if (cause instanceof PlatformError && cause.status === 402) throw cause;
      target.status = "failed";
      target.provider = provider;
      target.voice = requestedVoice || tts.voice;
      target.error = errorMessageOf(cause);
      target.at = now;
      failed += 1;
    }
    await saveRunOutput(userId, run.id, output, shots);
  }

  const latest = await findAudioRun(userId, context.planRunId);
  const view = await viewOf(userId, context, latest);
  return {
    view,
    generated_shots: targets.length,
    succeeded_shots: succeeded,
    failed_shots: failed,
    cue_count: view.cue_count,
  };
}

export async function setViralCloneAudioBgm(
  userId: number,
  taskId: number,
  input: { bgm_id?: unknown; volume?: unknown },
): Promise<ViralCloneAudioView> {
  const context = await loadContext(userId, taskId);
  const run = await ensureAudioRun(userId, context);
  const output = outputOf(run);
  const shots = mergeStored(context, output);
  const bgmId = Number(input.bgm_id);
  const volumeValue = Number(input.volume);
  const volume = Number.isFinite(volumeValue)
    ? Math.max(0, Math.min(100, Math.round(volumeValue)))
    : output.bgm_volume;

  if (!Number.isSafeInteger(bgmId) || bgmId <= 0) {
    output.bgm_id = null;
    output.bgm_title = "";
    output.bgm_url = "";
    output.bgm_volume = volume;
  } else {
    const track = await findBgmTrack(bgmId);
    if (!track) throw new AudioError("所选背景音乐不存在或已停用", 400);
    output.bgm_id = track.id;
    output.bgm_title = track.title;
    output.bgm_url = track.url;
    output.bgm_volume = volume;
  }

  await saveRunOutput(userId, run.id, output, shots);
  return viewOf(userId, context, await findAudioRun(userId, context.planRunId));
}
