import { SHOT_VIDEO_SECONDS } from "@/lib/viral-clone-shot-videos";

export const VIRAL_CLONE_AUDIO_RECIPE = "video:viral_clone_audio";
export const VIRAL_CLONE_AUDIO_VERSION = "1";
export const SHOT_AUDIO_SECONDS = SHOT_VIDEO_SECONDS;

export type AudioShotStatus = "pending" | "succeeded" | "failed";

export type AudioCue = {
  shot_index: number;
  index: number;
  start: number;
  end: number;
  text: string;
};

export type AudioShot = {
  index: number;
  start: number;
  end: number;
  shot_size: string;
  role: string;
  visual: string;
  script: string;
  text: string;
  status: AudioShotStatus;
  audio_url: string;
  audio_duration_sec: number;
  duration_source: "audio" | "estimated" | "";
  provider: string;
  voice: string;
  error: string;
  at: number;
  stale: boolean;
  overflow: boolean;
  cues: AudioCue[];
};

export type TtsProviderOption = {
  id: number;
  provider: string;
  name: string;
  model: string;
  voice: string;
  voices: string[];
  speed: number;
};

export type BgmTrack = {
  id: number;
  title: string;
  url: string;
  category: string;
  tags: string[];
};

export type BgmSelection = {
  id: number;
  title: string;
  url: string;
  volume: number;
};

export type ViralCloneAudioView = {
  task_id: number;
  plan_run_id: number;
  audio_run_id: number | null;
  shot_seconds: number;
  providers: TtsProviderOption[];
  bgm_options: BgmTrack[];
  bgm: BgmSelection | null;
  shots: AudioShot[];
  cues: AudioCue[];
  subtitle_srt: string;
  ready_count: number;
  failed_count: number;
  cue_count: number;
  total_seconds: number;
  updated_at: string | null;
};

export type AudioShotSnapshot = {
  index: number;
  start: number;
  end: number;
  shot_size: string;
  role: string;
  visual: string;
  script: string;
};

export function audioShotSnapshot(shot: AudioShotSnapshot): AudioShotSnapshot {
  return {
    index: shot.index,
    start: shot.start,
    end: shot.end,
    shot_size: shot.shot_size,
    role: shot.role,
    visual: shot.visual,
    script: shot.script,
  };
}

/** 逐镜口播优先使用改写脚本，没有脚本时回退原片口播。 */
export function voiceoverTextOf(shot: { script: string; original_narration: string }): string {
  return shot.script.trim() || shot.original_narration.trim();
}

/** 按句号/问号/感叹号/分号切句，过长句再按逗号分段，保证字幕逐句可读。 */
export function splitSubtitleSentences(text: string): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const sentences: string[] = [];
  const matches = clean.match(/[^。！？!?；;]+[。！？!?；;]?/g) ?? [];
  for (const raw of matches) {
    const sentence = raw.trim();
    if (!sentence) continue;
    if (sentence.length <= 24) {
      sentences.push(sentence);
      continue;
    }
    const parts = sentence
      .split(/(?<=[，,])/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length <= 1) {
      sentences.push(sentence);
      continue;
    }
    let buffer = "";
    for (const part of parts) {
      if (buffer && buffer.length + part.length > 24) {
        sentences.push(buffer);
        buffer = part;
      } else {
        buffer += part;
      }
    }
    if (buffer) sentences.push(buffer);
  }
  return sentences;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function estimateSpeechSeconds(text: string, speed = 1): number {
  const chars = text.replace(/\s+/g, "").length;
  if (!chars) return 0;
  const rate = speed > 0 && speed <= 2 ? speed : 1;
  return Math.max(0.8, round3(chars / 4.2 / rate));
}

/** 把音频时长按字数比例分给每句字幕，首尾相接，不重不漏。 */
export function buildCueTimeline(input: {
  shotIndex: number;
  startSec: number;
  durationSec: number;
  sentences: string[];
}): AudioCue[] {
  const sentences = input.sentences.map((item) => item.trim()).filter(Boolean);
  if (!sentences.length) return [];
  const duration = Math.max(0.1, input.durationSec);
  const weights = sentences.map((text) => Math.max(1, text.replace(/\s+/g, "").length));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const cues: AudioCue[] = [];
  let cursor = 0;
  sentences.forEach((text, index) => {
    const end =
      index === sentences.length - 1
        ? duration
        : cursor + (duration * weights[index]!) / totalWeight;
    cues.push({
      shot_index: input.shotIndex,
      index: index + 1,
      start: round3(input.startSec + cursor),
      end: round3(input.startSec + end),
      text,
    });
    cursor = end;
  });
  if (cues.length) cues[cues.length - 1]!.end = round3(input.startSec + duration);
  return cues;
}

function srtTime(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const hours = Math.floor(totalMs / 3_600_000);
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000);
  const whole = Math.floor((totalMs % 60_000) / 1000);
  const millis = totalMs % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(whole).padStart(2, "0")},${String(millis).padStart(3, "0")}`;
}

export function buildSrt(cues: AudioCue[]): string {
  return cues
    .map(
      (cue, index) =>
        `${index + 1}\n${srtTime(cue.start)} --> ${srtTime(cue.end)}\n${cue.text}`,
    )
    .join("\n\n");
}

export function audioStatusLabel(status: AudioShotStatus): string {
  if (status === "succeeded") return "已配音";
  if (status === "failed") return "配音失败";
  return "待配音";
}
