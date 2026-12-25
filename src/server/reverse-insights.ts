import { getReverseTask } from "@/server/creations";
import { extractInsightContent } from "@/server/insight-extraction";
import { ingestMediaUrl } from "@/server/media-ingest";
import { processVideoMedia } from "@/server/media-processing";
import { understandVideoMedia } from "@/server/media-understanding";
import {
  InsightError,
  createInsightFromUnderstanding,
  findInsightBySource,
  getInsightShotTimeline,
  type InsightRecord,
  type InsightShotTimelineView,
} from "@/server/insights";
import { storageKeyFromUrl } from "@/server/storage";

export type ReverseInsightView = {
  task_id: number;
  insight: InsightRecord;
  shots: InsightShotTimelineView;
};

async function ownedTask(userId: number, taskId: number) {
  try {
    return await getReverseTask(userId, taskId);
  } catch {
    throw new InsightError(404, "解析记录不存在");
  }
}

async function viewOf(
  userId: number,
  taskId: number,
  insight: InsightRecord,
): Promise<ReverseInsightView> {
  return {
    task_id: taskId,
    insight,
    shots: await getInsightShotTimeline(userId, insight.id),
  };
}

export async function getReverseInsight(
  userId: number,
  taskId: number,
): Promise<ReverseInsightView | null> {
  const task = await ownedTask(userId, taskId);
  const insight = await findInsightBySource(userId, task.source_url);
  return insight ? viewOf(userId, task.id, insight) : null;
}

export async function buildReverseInsight(
  userId: number,
  taskId: number,
): Promise<ReverseInsightView> {
  const task = await ownedTask(userId, taskId);
  const existing = await findInsightBySource(userId, task.source_url);
  if (existing) return viewOf(userId, task.id, existing);

  if (task.media_type !== "video" || !task.source_url) {
    throw new InsightError(400, "该解析记录没有可理解的原视频");
  }

  let targetUrl = task.source_url;
  if (!storageKeyFromUrl(targetUrl)) {
    const media = await ingestMediaUrl(targetUrl, {
      userId,
      folder: "reverse-insight",
    });
    if (!media.stored) {
      throw new InsightError(
        400,
        media.ingest_note || "原视频未能转存到站内存储，无法生成分镜理解",
      );
    }
    targetUrl = media.url;
  }

  const processing = await processVideoMedia(targetUrl, { userId });
  const understanding = await understandVideoMedia(processing, { userId });
  const extraction = await extractInsightContent(understanding, { userId });
  const persisted = extraction.note
    ? { ...understanding, notes: [...understanding.notes, extraction.note] }
    : understanding;
  const created = await createInsightFromUnderstanding(userId, persisted, {
    platform: task.platform,
    rights: "reference_only",
    overrides: extraction.content ?? undefined,
  });
  return viewOf(userId, task.id, created.insight);
}
