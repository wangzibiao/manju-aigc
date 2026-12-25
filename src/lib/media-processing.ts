export type MediaShot = {
  index: number;
  start_sec: number;
  end_sec: number;
};

export type MediaKeyframe = {
  index: number;
  time_sec: number;
  shot_index: number;
  url: string;
};

export type MediaCoverFrame = {
  time_sec: number;
  url: string;
};

export type MediaAudioTrack = {
  url: string;
  mime: string;
  size: number;
  duration_sec?: number;
  codec?: string;
};

export type MediaProcessingResult = {
  source_url: string;
  source_key?: string;
  duration_sec: number;
  width?: number;
  height?: number;
  fps?: number;
  has_audio: boolean;
  audio: MediaAudioTrack | null;
  cover: MediaCoverFrame | null;
  shots: MediaShot[];
  keyframes: MediaKeyframe[];
  scene_threshold: number;
  notes: string[];
  processed_at: string;
};

export const MEDIA_PROCESSING_MAX_DURATION_SEC = 600;
export const MEDIA_PROCESSING_DEFAULT_SCENE_THRESHOLD = 0.32;
export const MEDIA_PROCESSING_MAX_KEYFRAMES = 24;
export const MEDIA_PROCESSING_MAX_SHOTS = 120;
