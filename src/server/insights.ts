import { and, desc, eq, type SQL } from "drizzle-orm";

import type { MediaUnderstandingResult } from "@/lib/media-understanding";
import {
  SHOT_TIMELINE_PRECISION_SEC,
  SHOT_TIMELINE_TOLERANCE_SEC,
  buildShotTimeline,
  mediaFragmentUrl,
  type ShotTimeline,
  type ShotTimelineIssue,
  type SourceClipRef,
} from "@/lib/shot-timeline";
import {
  VIRAL_INSIGHT_SCHEMA_VERSION,
  buildViralInsightFromUnderstanding,
  validateViralInsight,
  type ViralInsightEvidence,
  type ViralInsightRights,
  type ViralInsightShot,
  type ViralInsightV1,
  type ViralInsightValidation,
} from "@/lib/viral-insight";
import { db } from "@/server/db";
import { insights } from "@/server/db/schema";

type InsightRow = typeof insights.$inferSelect;

export type InsightRecord = {
  id: number;
  type: string;
  schema_version: string;
  payload: ViralInsightV1;
  confidence: number;
  evidence: Record<string, unknown>;
  status: string;
  source_url: string;
  rights_note: string;
  create_time: Date;
  update_time: Date;
};

export class InsightError extends Error {
  readonly status: number;
  readonly issues: ViralInsightValidation["issues"];

  constructor(status: number, message: string, issues: ViralInsightValidation["issues"] = []) {
    super(message);
    this.name = "InsightError";
    this.status = status;
    this.issues = issues;
  }
}

function clampConfidence(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, Math.round(value * 1000) / 1000));
}

function confidenceOfEvidence(evidence: unknown): number {
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence)) return 0;
  const coverage = (evidence as { coverage?: unknown }).coverage;
  if (!coverage || typeof coverage !== "object" || Array.isArray(coverage)) return 0;
  const record = coverage as Record<string, unknown>;
  const shots = Number(record.shots);
  const ok = Number(record.ok);
  const degraded = Number(record.degraded);
  if (!Number.isFinite(shots) || shots <= 0) return 0;
  return clampConfidence((ok + degraded * 0.5) / shots);
}

function statusOf(
  requested: string | undefined,
  validation: ViralInsightValidation,
): "draft" | "ready" {
  const status = requested?.trim();
  if (status && status !== "draft" && status !== "ready") {
    throw new InsightError(400, "status 仅支持 draft / ready");
  }
  if (status === "ready" && !validation.ready) {
    throw new InsightError(400, "Insight 五块内容不完整，不能标记为 ready", validation.issues);
  }
  return status === "ready" || (!status && validation.ready) ? "ready" : "draft";
}

function evidenceObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {};
}

function withShotTimeline(
  payload: ViralInsightV1,
  evidence: unknown,
): Record<string, unknown> {
  const record = evidenceObject(evidence);
  const persistedDuration =
    typeof record.timeline === "object" && record.timeline !== null
      ? (record.timeline as { duration_sec?: unknown }).duration_sec
      : null;
  const fallbackDuration =
    typeof persistedDuration === "number" && Number.isFinite(persistedDuration)
      ? persistedDuration
      : null;
  record.timeline = buildShotTimeline(payload.shots, {
    sourceUrl: payload.source.url,
    duration: payload.source.duration ?? fallbackDuration,
  });
  return record;
}

type EvidenceShotDetail = {
  keyframe_url: string | null;
  keyframe_time_sec: number | null;
  status: string | null;
  sources: { asr: string; vision: string; ocr: string } | null;
  errors: string[];
};

function evidenceShotDetails(evidence: Record<string, unknown>): Map<number, EvidenceShotDetail> {
  const map = new Map<number, EvidenceShotDetail>();
  const shots = Array.isArray(evidence.shots) ? evidence.shots : [];
  for (const item of shots) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const index = Number(record.index);
    if (!Number.isSafeInteger(index) || index <= 0) continue;
    const sources =
      record.sources && typeof record.sources === "object" && !Array.isArray(record.sources)
        ? (record.sources as Record<string, unknown>)
        : null;
    map.set(index, {
      keyframe_url: typeof record.keyframe_url === "string" ? record.keyframe_url : null,
      keyframe_time_sec:
        typeof record.keyframe_time_sec === "number" && Number.isFinite(record.keyframe_time_sec)
          ? record.keyframe_time_sec
          : null,
      status: typeof record.status === "string" ? record.status : null,
      sources: sources
        ? {
            asr: typeof sources.asr === "string" ? sources.asr : "",
            vision: typeof sources.vision === "string" ? sources.vision : "",
            ocr: typeof sources.ocr === "string" ? sources.ocr : "",
          }
        : null,
      errors: Array.isArray(record.errors)
        ? record.errors.filter((error): error is string => typeof error === "string")
        : [],
    });
  }
  return map;
}

function narrationForShot(
  insight: InsightRecord,
  start: number,
  end: number,
): string {
  return insight.payload.transcript
    .filter((segment) => segment.end > start && segment.start < end && segment.text.trim())
    .map((segment) => segment.text.trim())
    .join("");
}

function serialize(row: InsightRow): InsightRecord {
  return {
    id: row.id,
    type: row.type,
    schema_version: row.schemaVersion,
    payload: row.payload as ViralInsightV1,
    confidence: Number(row.confidence),
    evidence:
      row.evidence && typeof row.evidence === "object" && !Array.isArray(row.evidence)
        ? (row.evidence as Record<string, unknown>)
        : {},
    status: row.status,
    source_url: row.sourceUrl,
    rights_note: row.rightsNote,
    create_time: row.createTime,
    update_time: row.updateTime,
  };
}

export function buildInsightEvidence(
  understanding: MediaUnderstandingResult,
): ViralInsightEvidence {
  return {
    source_url: understanding.source.url,
    understood_at: understanding.understood_at,
    transcript_status: understanding.transcript_status,
    transcript_timestamped: understanding.transcript_timestamped,
    coverage: understanding.coverage,
    metadata_only: understanding.metadata_only,
    shots: understanding.shots.map((shot) => ({
      index: shot.index,
      start: shot.start_sec,
      end: shot.end_sec,
      keyframe_url: shot.keyframe_url,
      keyframe_time_sec: shot.keyframe_time_sec,
      sources: shot.sources,
      status: shot.status,
      errors: shot.errors,
      ocr_blocks: shot.ocr?.blocks ?? [],
    })),
    timeline: buildShotTimeline(
      understanding.shots.map((shot) => ({
        index: shot.index,
        start: shot.start_sec,
        end: shot.end_sec,
      })),
      {
        sourceUrl: understanding.source.url,
        duration: understanding.source.duration_sec,
      },
    ),
    notes: understanding.notes,
  };
}

export function estimateInsightConfidence(understanding: MediaUnderstandingResult): number {
  const { shots, ok, degraded } = understanding.coverage;
  const shotScore = shots > 0 ? (ok + degraded * 0.5) / shots : 0;
  const transcriptScore = !understanding.source.has_audio
    ? 1
    : understanding.transcript_status === "ok" && understanding.transcript_timestamped
      ? 1
      : understanding.transcript_status === "ok"
        ? 0.5
        : 0;
  return clampConfidence(shotScore * 0.7 + transcriptScore * 0.3);
}

type BuildOverrides = NonNullable<
  Parameters<typeof buildViralInsightFromUnderstanding>[1]
>["overrides"];

export type CreateInsightInput = {
  payload: unknown;
  confidence?: number;
  evidence?: unknown;
  status?: string;
};

export async function createInsight(
  userId: number,
  input: CreateInsightInput,
): Promise<{ insight: InsightRecord; validation: ViralInsightValidation }> {
  const validation = validateViralInsight(input.payload);
  if (!validation.valid || !validation.value) {
    throw new InsightError(400, "Insight 契约校验失败", validation.issues);
  }
  const payload = validation.value;
  const status = statusOf(input.status, validation);
  const evidence = withShotTimeline(payload, input.evidence);
  const confidence = clampConfidence(
    input.confidence ?? confidenceOfEvidence(evidence),
  );

  const [row] = await db
    .insert(insights)
    .values({
      userId,
      type: payload.type,
      schemaVersion: VIRAL_INSIGHT_SCHEMA_VERSION,
      payload,
      confidence: confidence.toFixed(3),
      evidence,
      status,
      sourceUrl: payload.source.url,
      rightsNote: payload.source.rights,
      updateTime: new Date(),
    })
    .returning();
  if (!row) throw new InsightError(500, "Insight 保存失败");

  return { insight: serialize(row), validation };
}

export async function createInsightFromUnderstanding(
  userId: number,
  understanding: MediaUnderstandingResult,
  options: {
    platform?: string;
    rights?: ViralInsightRights;
    overrides?: BuildOverrides;
    status?: string;
  } = {},
): Promise<{ insight: InsightRecord; validation: ViralInsightValidation }> {
  const payload = buildViralInsightFromUnderstanding(understanding, {
    platform: options.platform,
    rights: options.rights,
    overrides: options.overrides,
  });
  return createInsight(userId, {
    payload,
    confidence: estimateInsightConfidence(understanding),
    evidence: buildInsightEvidence(understanding),
    status: options.status,
  });
}

export type ListInsightsOptions = {
  type?: string;
  status?: string;
  limit?: number;
  offset?: number;
};

export async function listInsights(
  userId: number,
  options: ListInsightsOptions = {},
): Promise<{ items: InsightRecord[]; total: number }> {
  const conditions: SQL[] = [eq(insights.userId, userId)];
  if (options.type?.trim()) conditions.push(eq(insights.type, options.type.trim()));
  if (options.status?.trim()) conditions.push(eq(insights.status, options.status.trim()));
  const where = and(...conditions);
  const limit = Math.min(100, Math.max(1, Math.floor(options.limit ?? 20)));
  const offset = Math.max(0, Math.floor(options.offset ?? 0));

  const items = await db
    .select()
    .from(insights)
    .where(where)
    .orderBy(desc(insights.createTime))
    .limit(limit)
    .offset(offset);
  const all = await db.select({ id: insights.id }).from(insights).where(where);
  return { items: items.map(serialize), total: all.length };
}

export async function getInsight(userId: number, insightId: number): Promise<InsightRecord> {
  if (!Number.isSafeInteger(insightId) || insightId <= 0) {
    throw new InsightError(404, "Insight 不存在");
  }
  const [row] = await db
    .select()
    .from(insights)
    .where(and(eq(insights.id, insightId), eq(insights.userId, userId)))
    .limit(1);
  if (!row) throw new InsightError(404, "Insight 不存在");
  return serialize(row);
}

export async function findInsightBySource(
  userId: number,
  sourceUrl: string,
): Promise<InsightRecord | null> {
  const url = sourceUrl.trim();
  if (!url) return null;
  const [row] = await db
    .select()
    .from(insights)
    .where(and(eq(insights.userId, userId), eq(insights.sourceUrl, url)))
    .orderBy(desc(insights.createTime), desc(insights.id))
    .limit(1);
  return row ? serialize(row) : null;
}

export async function readReadyInsight(
  userId: number,
  insightId: number,
): Promise<InsightRecord> {
  const insight = await getInsight(userId, insightId);
  if (insight.status !== "ready") {
    throw new InsightError(409, "Insight 尚未就绪，不能交给 Recipe 消费");
  }
  return insight;
}

export type InsightShotView = ViralInsightShot & {
  duration_sec: number;
  narration: string;
  keyframe_url: string | null;
  keyframe_time_sec: number | null;
  status: string | null;
  sources: { asr: string; vision: string; ocr: string } | null;
  errors: string[];
  clip: SourceClipRef;
};

export type InsightShotTimelineView = {
  insight_id: number;
  status: string;
  source: { url: string; duration: number | null; rights: string };
  tolerance_sec: number;
  precision_sec: number;
  max_rounding_error_sec: number;
  within_tolerance: boolean;
  shots: InsightShotView[];
  issues: ShotTimelineIssue[];
};

export type InsightShotDetail = {
  insight_id: number;
  status: string;
  source: { url: string; duration: number | null; rights: string };
  tolerance_sec: number;
  precision_sec: number;
  within_tolerance: boolean;
  shot: InsightShotView;
};

function timelineForInsight(insight: InsightRecord): ShotTimeline {
  const persisted = insight.evidence.timeline;
  const persistedDuration =
    persisted && typeof persisted === "object" && !Array.isArray(persisted)
      ? (persisted as { duration_sec?: unknown }).duration_sec
      : null;
  return buildShotTimeline(insight.payload.shots, {
    sourceUrl: insight.payload.source.url,
    duration:
      insight.payload.source.duration ??
      (typeof persistedDuration === "number" && Number.isFinite(persistedDuration)
        ? persistedDuration
        : null),
  });
}

function shotViews(
  insight: InsightRecord,
  timeline: ShotTimeline,
): InsightShotView[] {
  const clips = new Map(timeline.shots.map((clip) => [clip.index, clip]));
  const details = evidenceShotDetails(insight.evidence);
  return insight.payload.shots.map((shot) => {
    const clip = clips.get(shot.index);
    const detail = details.get(shot.index);
    const start = Math.round(shot.start * 1000) / 1000;
    const end = Math.round(shot.end * 1000) / 1000;
    return {
      ...shot,
      start,
      end,
      duration_sec: clip?.duration_sec ?? Math.max(0, Math.round((end - start) * 1000) / 1000),
      narration: narrationForShot(insight, start, end),
      keyframe_url: detail?.keyframe_url ?? null,
      keyframe_time_sec: detail?.keyframe_time_sec ?? null,
      status: detail?.status ?? null,
      sources: detail?.sources ?? null,
      errors: detail?.errors ?? [],
      clip:
        clip ?? {
          index: shot.index,
          kind: "source_video_range",
          url: insight.payload.source.url,
          start,
          end,
          duration_sec: Math.max(0, Math.round((end - start) * 1000) / 1000),
          fragment_url: mediaFragmentUrl(insight.payload.source.url, start, end),
          precision_sec: SHOT_TIMELINE_PRECISION_SEC,
        },
    };
  });
}

export async function getInsightShotTimeline(
  userId: number,
  insightId: number,
): Promise<InsightShotTimelineView> {
  const insight = await getInsight(userId, insightId);
  const timeline = timelineForInsight(insight);
  return {
    insight_id: insight.id,
    status: insight.status,
    source: {
      url: insight.payload.source.url,
      duration: insight.payload.source.duration,
      rights: insight.payload.source.rights,
    },
    tolerance_sec: SHOT_TIMELINE_TOLERANCE_SEC,
    precision_sec: SHOT_TIMELINE_PRECISION_SEC,
    max_rounding_error_sec: timeline.max_rounding_error_sec,
    within_tolerance: timeline.within_tolerance,
    shots: shotViews(insight, timeline),
    issues: timeline.issues,
  };
}

export async function getInsightShot(
  userId: number,
  insightId: number,
  shotIndex: number,
): Promise<InsightShotDetail> {
  if (!Number.isSafeInteger(shotIndex) || shotIndex <= 0) {
    throw new InsightError(404, "分镜不存在");
  }
  const timeline = await getInsightShotTimeline(userId, insightId);
  const shot = timeline.shots.find((item) => item.index === shotIndex);
  if (!shot) throw new InsightError(404, "分镜不存在");
  return {
    insight_id: timeline.insight_id,
    status: timeline.status,
    source: timeline.source,
    tolerance_sec: timeline.tolerance_sec,
    precision_sec: timeline.precision_sec,
    within_tolerance: timeline.within_tolerance,
    shot,
  };
}
