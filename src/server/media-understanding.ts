import {
  MEDIA_UNDERSTANDING_MAX_SHOTS,
  type FrameAnalysis,
  type FrameTextBlock,
  type MediaUnderstandingResult,
  type ShotUnderstanding,
  type TranscriptSegment,
  type TranscriptionResult,
  type UnderstandingSourceStatus,
  type UnderstandingStatus,
} from "@/lib/media-understanding";
import type { MediaKeyframe, MediaProcessingResult, MediaShot } from "@/lib/media-processing";
import {
  analyzeVideoFrame,
  optionalScene,
  transcribeAudioDetailed,
  type SceneCallContext,
} from "@/server/ai";
import { absoluteMediaUrl } from "@/server/storage";

const FRAME_CONCURRENCY = 3;

export type FrameAnalysisResponse = {
  raw: string;
  data: Record<string, unknown> | null;
};

export type MediaUnderstandingDeps = {
  transcribe: (audioUrl: string, context: SceneCallContext) => Promise<TranscriptionResult | null>;
  analyzeFrame: (imageUrl: string, context: SceneCallContext) => Promise<FrameAnalysisResponse | null>;
};

export type UnderstandMediaOptions = {
  userId: number;
  runId?: number | null;
  maxShots?: number;
  deps?: Partial<MediaUnderstandingDeps>;
};

type FrameState = {
  status: UnderstandingSourceStatus;
  analysis: FrameAnalysis | null;
  error: string;
};

const defaultDeps: MediaUnderstandingDeps = {
  async transcribe(audioUrl, context) {
    return optionalScene(
      "asr_transcribe",
      (config) => transcribeAudioDetailed(config, audioUrl),
      context,
    );
  },
  async analyzeFrame(imageUrl, context) {
    return optionalScene(
      "vision_analyze",
      (config, report) => analyzeVideoFrame(config, imageUrl, report),
      context,
    );
  },
};

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : "未知错误";
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function firstText(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = textOf(record[key]);
    if (value) return value;
  }
  return "";
}

function jsonArray(value: unknown): unknown[] | null {
  if (typeof value !== "string") return null;
  const clean = value.trim();
  if (!clean.startsWith("[")) return null;
  try {
    const parsed = JSON.parse(clean);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function stringList(value: unknown): string[] {
  const list = Array.isArray(value) ? value : jsonArray(value);
  if (list) {
    return list
      .map((item) => {
        if (typeof item === "string") return item.trim();
        const record = item && typeof item === "object" && !Array.isArray(item)
          ? (item as Record<string, unknown>)
          : {};
        return firstText(record, ["text", "content", "文字", "内容"]);
      })
      .filter(Boolean);
  }

  const single = textOf(value);
  if (!single || single === "[]" || /^(无|没有|未检测到)(文字)?$/.test(single)) return [];
  return [single];
}

function blockList(value: unknown): FrameTextBlock[] {
  const list = Array.isArray(value) ? value : jsonArray(value);
  if (!list) return [];
  const blocks: FrameTextBlock[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (typeof item === "string") {
      const text = item.trim();
      if (!text) continue;
      const key = `|${text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      blocks.push({ text });
      continue;
    }
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const text = firstText(record, ["text", "content", "文字", "内容"]);
    if (!text) continue;
    const position = firstText(record, ["position", "位置", "region", "area"]);
    const key = `${position}|${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    blocks.push(position ? { text, position } : { text });
  }
  return blocks;
}

function confidenceOf(value: unknown): number | null {
  const parsed = Number(typeof value === "string" ? value.replace("%", "").trim() : value);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  const normalized = parsed > 1 && parsed <= 100 ? parsed / 100 : parsed;
  return Math.min(1, Math.round(normalized * 1000) / 1000);
}

export function normalizeFrameAnalysis(data: Record<string, unknown> | null): FrameAnalysis | null {
  if (!data) return null;

  const visual = firstText(data, ["visual", "description", "画面描述", "画面", "主体", "caption"]);
  const shotSize = firstText(data, ["shot_size", "shotSize", "景别", "镜头"]);
  const scene = firstText(data, ["scene", "场景"]);
  const emotion = firstText(data, ["emotion", "情绪", "表情"]);
  const product = firstText(data, ["product", "商品", "产品"]);
  const directOverlay = stringList(
    data.text_overlay ?? data.textOverlay ?? data["画面文字"] ?? data.ocr_text ?? data["OCR文字"],
  );
  const blocks = blockList(data.text_blocks ?? data.textBlocks ?? data["文字块"]);
  const items = [...new Set([...directOverlay, ...blocks.map((block) => block.text)])];

  if (!visual && !shotSize && !scene && !emotion && !product && !items.length) return null;

  return {
    visual,
    shot_size: shotSize,
    scene,
    emotion,
    product,
    text_overlay: items,
    text_blocks: blocks,
    ocr_confidence: confidenceOf(data.ocr_confidence ?? data.ocrConfidence ?? data["文字置信度"]),
  };
}

function normalizeTranscript(result: TranscriptionResult): TranscriptionResult {
  const seen = new Set<string>();
  const segments = result.segments
    .filter((segment) => segment.text && segment.end_sec >= segment.start_sec)
    .sort((a, b) => a.start_sec - b.start_sec || a.end_sec - b.end_sec)
    .filter((segment) => {
      const key = `${segment.start_sec}|${segment.end_sec}|${segment.text}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  return {
    text: result.text.trim() || segments.map((segment) => segment.text).join("\n"),
    segments,
    timestamped: segments.length > 0,
  };
}

export function assignNarrationToShots(
  shots: MediaShot[],
  segments: TranscriptSegment[],
): TranscriptSegment[][] {
  const buckets: TranscriptSegment[][] = shots.map(() => []);
  for (const segment of segments) {
    let bestIndex = -1;
    let bestOverlap = 0;
    shots.forEach((shot, index) => {
      const overlap =
        Math.min(segment.end_sec, shot.end_sec) - Math.max(segment.start_sec, shot.start_sec);
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        bestIndex = index;
      }
    });

    if (bestIndex < 0) {
      bestIndex = shots.findIndex(
        (shot) => segment.start_sec >= shot.start_sec && segment.start_sec < shot.end_sec,
      );
    }
    if (bestIndex >= 0) buckets[bestIndex].push(segment);
  }
  return buckets;
}

function shotStatusOf(
  sources: ShotUnderstanding["sources"],
  hasAudio: boolean,
): UnderstandingStatus {
  const visionOk = sources.vision === "ok";
  const asrOk = sources.asr === "ok";
  if (visionOk && (asrOk || !hasAudio)) return "ok";
  if (visionOk || asrOk) return "degraded";
  return "failed";
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  task: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await task(items[index], index);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker()),
  );
  return results;
}

function clampMaxShots(value: number | undefined): number {
  if (value === undefined) return MEDIA_UNDERSTANDING_MAX_SHOTS;
  const parsed = Math.floor(Number(value));
  if (!Number.isFinite(parsed)) return MEDIA_UNDERSTANDING_MAX_SHOTS;
  return Math.min(MEDIA_UNDERSTANDING_MAX_SHOTS, Math.max(1, parsed));
}

export async function understandVideoMedia(
  processing: MediaProcessingResult,
  options: UnderstandMediaOptions,
): Promise<MediaUnderstandingResult> {
  const transcribe = options.deps?.transcribe ?? defaultDeps.transcribe;
  const analyzeFrame = options.deps?.analyzeFrame ?? defaultDeps.analyzeFrame;
  const maxShots = clampMaxShots(options.maxShots);
  const runId = options.runId ?? null;
  const notes: string[] = [];
  const noteKeys = new Set<string>();
  const addNote = (note: string) => {
    if (noteKeys.has(note)) return;
    noteKeys.add(note);
    notes.push(note);
  };

  let transcriptStatus: UnderstandingSourceStatus = "missing";
  let transcriptError = "";
  let transcription: TranscriptionResult = { text: "", segments: [], timestamped: false };

  if (!processing.has_audio || !processing.audio) {
    addNote("视频无音轨，未执行口播转写");
  } else {
    try {
      const audioUrl = await absoluteMediaUrl(processing.audio.url);
      const result = await transcribe(audioUrl, {
        userId: options.userId,
        capability: "asr.transcribe",
        runId,
        stepKey: "media_understanding_asr",
      });
      if (result) {
        transcription = normalizeTranscript(result);
        transcriptStatus = "ok";
        if (!transcription.timestamped) {
          addNote("转写结果缺少时间戳，未按镜头拆分口播");
        }
      } else {
        addNote("后台未配置音频转写服务，口播未识别");
      }
    } catch (cause) {
      transcriptStatus = "failed";
      transcriptError = errorMessage(cause);
      addNote(`口播转写失败：${transcriptError}`);
    }
  }

  const narrationBuckets = transcription.timestamped
    ? assignNarrationToShots(processing.shots, transcription.segments)
    : processing.shots.map(() => []);
  const keyframeByShot = new Map<number, MediaKeyframe>();
  for (const frame of processing.keyframes) {
    if (!keyframeByShot.has(frame.shot_index)) keyframeByShot.set(frame.shot_index, frame);
  }

  let visionUnavailable = false;
  const frameStates = await mapLimit(
    processing.shots.slice(0, maxShots),
    FRAME_CONCURRENCY,
    async (shot): Promise<FrameState> => {
      const keyframe = keyframeByShot.get(shot.index);
      if (!keyframe) {
        return { status: "missing", analysis: null, error: "未抽到该镜头关键帧" };
      }
      if (visionUnavailable) {
        return { status: "missing", analysis: null, error: "后台未配置视觉理解服务" };
      }

      try {
        const imageUrl = await absoluteMediaUrl(keyframe.url);
        const result = await analyzeFrame(imageUrl, {
          userId: options.userId,
          capability: "vision.analyze",
          runId,
          stepKey: `media_understanding_shot_${shot.index}`,
        });
        if (!result) {
          visionUnavailable = true;
          return { status: "missing", analysis: null, error: "后台未配置视觉理解服务" };
        }
        const analysis = normalizeFrameAnalysis(result.data);
        if (!analysis) {
          return { status: "failed", analysis: null, error: "视觉模型返回缺少可用字段" };
        }
        return { status: "ok", analysis, error: "" };
      } catch (cause) {
        return { status: "failed", analysis: null, error: errorMessage(cause) };
      }
    },
  );

  if (processing.shots.length > maxShots) {
    addNote(`镜头数超过单次理解上限 ${maxShots}，超出部分未做画面理解`);
  }
  const missingVision = frameStates.filter((state) => state.status === "missing").length;
  if (missingVision && visionUnavailable) addNote("后台未配置视觉理解服务，画面理解已降级");

  const shots: ShotUnderstanding[] = processing.shots.map((shot, index) => {
    const narration = narrationBuckets[index] ?? [];
    const errors: string[] = [];
    const frame = frameStates[index];

    let asrSource: UnderstandingSourceStatus;
    if (!processing.has_audio || !processing.audio) {
      asrSource = "missing";
    } else if (transcriptStatus === "ok" && transcription.timestamped) {
      asrSource = "ok";
    } else if (transcriptStatus === "ok") {
      asrSource = "missing";
      errors.push("转写结果无时间戳，未对齐到镜头");
    } else {
      asrSource = transcriptStatus;
      if (transcriptStatus === "failed") {
        errors.push(`口播转写失败：${transcriptError}`);
      } else {
        errors.push("未配置音频转写服务");
      }
    }

    let visionSource: UnderstandingSourceStatus;
    let analysis: FrameAnalysis | null = null;
    if (!frame) {
      visionSource = "skipped";
      errors.push(`超出单次理解镜头上限（${maxShots}），未做画面理解`);
    } else {
      visionSource = frame.status;
      analysis = frame.analysis;
      if (frame.error) errors.push(`画面理解失败：${frame.error}`);
    }

    const sources: ShotUnderstanding["sources"] = {
      asr: asrSource,
      vision: visionSource,
      ocr: visionSource,
    };
    const status = shotStatusOf(sources, processing.has_audio && Boolean(processing.audio));
    const ocr = analysis
      ? {
          text: analysis.text_overlay.join("\n"),
          items: analysis.text_overlay,
          blocks: analysis.text_blocks,
          confidence: analysis.ocr_confidence,
        }
      : null;

    return {
      index: shot.index,
      start_sec: shot.start_sec,
      end_sec: shot.end_sec,
      keyframe_url: keyframeByShot.get(shot.index)?.url ?? null,
      keyframe_time_sec: keyframeByShot.get(shot.index)?.time_sec ?? null,
      narration,
      narration_text: narration.map((segment) => segment.text).join("\n"),
      visual: analysis
        ? {
            description: analysis.visual,
            shot_size: analysis.shot_size,
            scene: analysis.scene,
            emotion: analysis.emotion,
            product: analysis.product,
          }
        : null,
      ocr,
      text_overlay: ocr?.text ?? "",
      sources,
      status,
      degraded: status !== "ok",
      errors: [...new Set(errors)],
    };
  });

  const coverage = {
    shots: shots.length,
    processed: Math.min(shots.length, maxShots),
    ok: shots.filter((shot) => shot.status === "ok").length,
    degraded: shots.filter((shot) => shot.status === "degraded").length,
    failed: shots.filter((shot) => shot.status === "failed").length,
  };
  const status: UnderstandingStatus =
    !shots.length || coverage.failed === shots.length
      ? "failed"
      : coverage.ok === shots.length
        ? "ok"
        : "degraded";
  if (coverage.degraded || coverage.failed) {
    addNote(`${coverage.degraded + coverage.failed} 个镜头已降级或失败，结果按镜头保留可用部分`);
  }
  if (!processing.shots.length) addNote("未检测到可用镜头");

  const metadataOnly =
    shots.length > 0 &&
    shots.every((shot) => !shot.visual && !shot.narration_text && !shot.text_overlay);
  if (metadataOnly) {
    addNote("理解失败：未获得可对齐到分镜的口播或画面内容，仅保留原片与分镜元数据，未生成结构、风格与风险");
  }

  return {
    type: "source_video",
    source: {
      url: processing.source_url,
      duration_sec: processing.duration_sec,
      width: processing.width,
      height: processing.height,
      fps: processing.fps,
      has_audio: processing.has_audio,
    },
    transcript: transcription.timestamped ? transcription.segments : [],
    transcript_text: transcriptStatus === "ok" ? transcription.text : "",
    transcript_status: transcriptStatus,
    transcript_timestamped: transcription.timestamped,
    transcript_error: transcriptError,
    shots,
    ocr_text: shots.map((shot) => shot.ocr?.text).filter(Boolean).join("\n"),
    status,
    metadata_only: metadataOnly,
    coverage,
    notes,
    understood_at: new Date().toISOString(),
  };
}
