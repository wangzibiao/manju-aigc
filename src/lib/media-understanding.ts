export type TranscriptSegment = {
  start_sec: number;
  end_sec: number;
  text: string;
};

export type TranscriptionResult = {
  text: string;
  segments: TranscriptSegment[];
  timestamped: boolean;
};

export type FrameTextBlock = {
  text: string;
  position?: string;
};

export type FrameAnalysis = {
  visual: string;
  shot_size: string;
  scene: string;
  emotion: string;
  product: string;
  text_overlay: string[];
  text_blocks: FrameTextBlock[];
  ocr_confidence: number | null;
};

export type UnderstandingSourceStatus = "ok" | "missing" | "failed" | "skipped";
export type UnderstandingStatus = "ok" | "degraded" | "failed";

export type ShotUnderstanding = {
  index: number;
  start_sec: number;
  end_sec: number;
  keyframe_url: string | null;
  keyframe_time_sec: number | null;
  narration: TranscriptSegment[];
  narration_text: string;
  visual: {
    description: string;
    shot_size: string;
    scene: string;
    emotion: string;
    product: string;
  } | null;
  ocr: {
    text: string;
    items: string[];
    blocks: FrameTextBlock[];
    confidence: number | null;
  } | null;
  text_overlay: string;
  sources: {
    asr: UnderstandingSourceStatus;
    vision: UnderstandingSourceStatus;
    ocr: UnderstandingSourceStatus;
  };
  status: UnderstandingStatus;
  degraded: boolean;
  errors: string[];
};

export type MediaUnderstandingResult = {
  type: "source_video";
  source: {
    url: string;
    duration_sec: number;
    width?: number;
    height?: number;
    fps?: number;
    has_audio: boolean;
  };
  transcript: TranscriptSegment[];
  transcript_text: string;
  transcript_status: UnderstandingSourceStatus;
  transcript_timestamped: boolean;
  transcript_error: string;
  shots: ShotUnderstanding[];
  ocr_text: string;
  status: UnderstandingStatus;
  metadata_only: boolean;
  coverage: {
    shots: number;
    processed: number;
    ok: number;
    degraded: number;
    failed: number;
  };
  notes: string[];
  understood_at: string;
};

export const MEDIA_UNDERSTANDING_MAX_SHOTS = 24;
export const MEDIA_UNDERSTANDING_MAX_TRANSCRIPT_SEGMENTS = 5_000;
