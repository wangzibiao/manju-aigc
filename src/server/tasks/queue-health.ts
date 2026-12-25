import { sql } from "drizzle-orm";

import { db } from "@/server/db";
import { aiTasks } from "@/server/db/schema";

export type QueueThresholds = {
  backlog: number;
  oldestSec: number;
};

export type QueueSnapshot = {
  queued: number;
  running: number;
  staleLeases: number;
  oldestQueuedAgeSec: number;
  failed24h: number;
  thresholds: QueueThresholds;
  alert: boolean;
};

function envInt(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(process.env[name] ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function queueThresholds(): QueueThresholds {
  return {
    backlog: envInt("AI_QUEUE_BACKLOG_WARN", 50, 1, 100_000),
    oldestSec: envInt("AI_QUEUE_OLDEST_WARN_SEC", 300, 10, 86_400),
  };
}

/**
 * 队列健康快照：排队数、执行中、过期租约、最老排队时长与近 24h 失败数。
 * 积压判定只看排队数与最老排队时长，租约过期只作为观测指标（长视频轮询间正常）。
 */
export async function queueSnapshot(now = new Date()): Promise<QueueSnapshot> {
  const nowIso = now.toISOString();
  const dayAgoIso = new Date(now.getTime() - 86_400_000).toISOString();
  const [row] = await db
    .select({
      queued: sql<number>`count(*) filter (where ${aiTasks.state} = 'queued')::int`,
      running: sql<number>`count(*) filter (where ${aiTasks.state} = 'running')::int`,
      staleLeases: sql<number>`count(*) filter (where ${aiTasks.state} = 'running' and ${aiTasks.leaseExpiresAt} is not null and ${aiTasks.leaseExpiresAt} < ${nowIso}::timestamptz)::int`,
      oldestQueuedAt: sql<Date | null>`min(${aiTasks.createTime}) filter (where ${aiTasks.state} = 'queued')`,
      failed24h: sql<number>`count(*) filter (where ${aiTasks.state} in ('failed', 'expired') and ${aiTasks.updateTime} > ${dayAgoIso}::timestamptz)::int`,
    })
    .from(aiTasks);

  const queued = Number(row?.queued ?? 0);
  const oldest = row?.oldestQueuedAt ? new Date(row.oldestQueuedAt) : null;
  const oldestQueuedAgeSec = oldest
    ? Math.max(0, Math.round((now.getTime() - oldest.getTime()) / 1000))
    : 0;
  const thresholds = queueThresholds();

  return {
    queued,
    running: Number(row?.running ?? 0),
    staleLeases: Number(row?.staleLeases ?? 0),
    oldestQueuedAgeSec,
    failed24h: Number(row?.failed24h ?? 0),
    thresholds,
    alert: queued >= thresholds.backlog || oldestQueuedAgeSec >= thresholds.oldestSec,
  };
}
