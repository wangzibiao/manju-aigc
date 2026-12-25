import type { AudioCue, AudioShotStatus } from "@/lib/viral-clone-audio";
import { SHOT_VIDEO_SECONDS, type ShotVideoStatus } from "@/lib/viral-clone-shot-videos";

export const VIRAL_CLONE_ASSEMBLY_RECIPE = "video:viral_clone_assembly";
export const VIRAL_CLONE_ASSEMBLY_VERSION = "1";
export const ASSEMBLY_SHOT_SECONDS = SHOT_VIDEO_SECONDS;
export const ASSEMBLY_WIDTH = 720;
export const ASSEMBLY_HEIGHT = 1280;
export const ASSEMBLY_FPS = 30;
export const ASSEMBLY_MIN_SECONDS = 15;
export const ASSEMBLY_MAX_SECONDS = 60;

export type AssemblyStatus = "idle" | "running" | "succeeded" | "failed";

export type AssemblyShot = {
  index: number;
  start: number;
  end: number;
  shot_size: string;
  role: string;
  video_url: string;
  audio_url: string;
  video_status: ShotVideoStatus;
  audio_status: AudioShotStatus;
  video_stale: boolean;
  audio_stale: boolean;
  overflow: boolean;
  cues: AudioCue[];
  ready: boolean;
  blocker: string;
};

export type ViralCloneAssemblyView = {
  task_id: number;
  plan_run_id: number;
  video_run_id: number | null;
  audio_run_id: number | null;
  assembly_run_id: number | null;
  product_title: string;
  shot_seconds: number;
  total_seconds: number;
  status: AssemblyStatus;
  video_url: string;
  cover_url: string;
  subtitle_srt: string;
  duration_sec: number;
  size_bytes: number;
  width: number;
  height: number;
  fps: number;
  stale: boolean;
  notes: string[];
  bgm_title: string;
  bgm_volume: number;
  error: string;
  shots: AssemblyShot[];
  ready_count: number;
  blocked_count: number;
  blockers: string[];
  assembled_at: string | null;
  updated_at: string | null;
};

export function assemblyStatusLabel(status: AssemblyStatus): string {
  if (status === "running") return "合成中";
  if (status === "succeeded") return "已合成";
  if (status === "failed") return "合成失败";
  return "待合成";
}

export function assemblyBlockers(shots: AssemblyShot[]): string[] {
  return shots.map((shot) => shot.blocker).filter(Boolean);
}
