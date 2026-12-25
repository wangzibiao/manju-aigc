import { and, gte, sql } from "drizzle-orm";

import { db } from "@/server/db";
import { aiTasks, apiRequestLogs } from "@/server/db/schema";

export type ApiObservabilityStat = {
  requests: number;
  succeeded: number;
  failed: number;
  successRate: number | null;
  avgLatencyMs: number | null;
  lastCallAt: string | null;
  taskCount: number;
  pointsConsumed: number;
  upstreamCost: number;
};

export type ApiObservabilityStats = {
  days: number;
  byMethod: Record<string, ApiObservabilityStat>;
  byConfig: Record<string, ApiObservabilityStat>;
};

export function emptyObservabilityStat(): ApiObservabilityStat {
  return {
    requests: 0,
    succeeded: 0,
    failed: 0,
    successRate: null,
    avgLatencyMs: null,
    lastCallAt: null,
    taskCount: 0,
    pointsConsumed: 0,
    upstreamCost: 0,
  };
}

function toIso(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function normalizeDays(days: number): number {
  if (!Number.isFinite(days) || days <= 0) return 30;
  return Math.min(365, Math.max(1, Math.round(days)));
}

type RequestAggRow = {
  key: string;
  total: number;
  failed: number;
  avgLatency: number;
  lastAt: Date | string | null;
};

type TaskAggRow = {
  key: string;
  taskCount: number;
  pointsConsumed: number;
  upstreamCost: number;
};

function mergeStats(
  stats: Record<string, ApiObservabilityStat>,
  key: string,
  request?: RequestAggRow,
  task?: TaskAggRow,
): void {
  const current = stats[key] ?? emptyObservabilityStat();
  if (request) {
    const total = Number(request.total ?? 0) || 0;
    const failed = Number(request.failed ?? 0) || 0;
    current.requests = total;
    current.failed = failed;
    current.succeeded = Math.max(0, total - failed);
    current.successRate = total > 0 ? Math.round((current.succeeded / total) * 1000) / 10 : null;
    current.avgLatencyMs = Math.round(Number(request.avgLatency ?? 0) || 0);
    current.lastCallAt = toIso(request.lastAt);
  }
  if (task) {
    current.taskCount = Number(task.taskCount ?? 0) || 0;
    current.pointsConsumed = Number(task.pointsConsumed ?? 0) || 0;
    current.upstreamCost = Math.round((Number(task.upstreamCost ?? 0) || 0) * 1000000) / 1000000;
  }
  stats[key] = current;
}

export async function getApiObservabilityStats(daysInput = 30): Promise<ApiObservabilityStats> {
  const days = normalizeDays(daysInput);
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  const [requestByMethod, requestByConfig, taskByMethod, taskByConfig] = await Promise.all([
    db
      .select({
        key: apiRequestLogs.methodKey,
        total: sql<number>`count(*)::int`,
        failed: sql<number>`sum(case when ${apiRequestLogs.statusCode} >= 400 or ${apiRequestLogs.statusCode} = 0 then 1 else 0 end)::int`,
        avgLatency: sql<number>`coalesce(avg(${apiRequestLogs.latencyMs}), 0)::float`,
        lastAt: sql<Date | string | null>`max(${apiRequestLogs.createTime})`,
      })
      .from(apiRequestLogs)
      .where(
        and(
          gte(apiRequestLogs.createTime, since),
          sql`${apiRequestLogs.methodKey} <> ''`,
        ),
      )
      .groupBy(apiRequestLogs.methodKey),
    db
      .select({
        key: sql<string>`${apiRequestLogs.apiConfigId}::text`,
        total: sql<number>`count(*)::int`,
        failed: sql<number>`sum(case when ${apiRequestLogs.statusCode} >= 400 or ${apiRequestLogs.statusCode} = 0 then 1 else 0 end)::int`,
        avgLatency: sql<number>`coalesce(avg(${apiRequestLogs.latencyMs}), 0)::float`,
        lastAt: sql<Date | string | null>`max(${apiRequestLogs.createTime})`,
      })
      .from(apiRequestLogs)
      .where(
        and(
          gte(apiRequestLogs.createTime, since),
          sql`${apiRequestLogs.apiConfigId} is not null`,
        ),
      )
      .groupBy(apiRequestLogs.apiConfigId),
    db
      .select({
        key: sql<string>`coalesce(${aiTasks.options}->>'api_method_key', '')`,
        taskCount: sql<number>`count(*)::int`,
        pointsConsumed: sql<number>`coalesce(sum(greatest(${aiTasks.pointsCharged} - ${aiTasks.pointsRefunded}, 0)), 0)::bigint`,
        upstreamCost: sql<number>`coalesce(sum(${aiTasks.upstreamCost}), 0)::float`,
      })
      .from(aiTasks)
      .where(
        and(
          gte(aiTasks.createTime, since),
          sql`${aiTasks.options}->>'api_method_key' is not null`,
          sql`${aiTasks.options}->>'api_method_key' <> ''`,
        ),
      )
      .groupBy(sql`coalesce(${aiTasks.options}->>'api_method_key', '')`),
    db
      .select({
        key: sql<string>`${aiTasks.apiConfigId}::text`,
        taskCount: sql<number>`count(*)::int`,
        pointsConsumed: sql<number>`coalesce(sum(greatest(${aiTasks.pointsCharged} - ${aiTasks.pointsRefunded}, 0)), 0)::bigint`,
        upstreamCost: sql<number>`coalesce(sum(${aiTasks.upstreamCost}), 0)::float`,
      })
      .from(aiTasks)
      .where(
        and(
          gte(aiTasks.createTime, since),
          sql`${aiTasks.apiConfigId} is not null`,
        ),
      )
      .groupBy(aiTasks.apiConfigId),
  ]);

  const byMethod: Record<string, ApiObservabilityStat> = {};
  const byConfig: Record<string, ApiObservabilityStat> = {};

  for (const row of requestByMethod) {
    mergeStats(byMethod, row.key, {
      key: row.key,
      total: Number(row.total ?? 0),
      failed: Number(row.failed ?? 0),
      avgLatency: Number(row.avgLatency ?? 0),
      lastAt: row.lastAt,
    });
  }
  for (const row of requestByConfig) {
    if (!row.key) continue;
    mergeStats(byConfig, row.key, {
      key: row.key,
      total: Number(row.total ?? 0),
      failed: Number(row.failed ?? 0),
      avgLatency: Number(row.avgLatency ?? 0),
      lastAt: row.lastAt,
    });
  }
  for (const row of taskByMethod) {
    if (!row.key) continue;
    mergeStats(byMethod, row.key, undefined, {
      key: row.key,
      taskCount: Number(row.taskCount ?? 0),
      pointsConsumed: Number(row.pointsConsumed ?? 0),
      upstreamCost: Number(row.upstreamCost ?? 0),
    });
  }
  for (const row of taskByConfig) {
    if (!row.key) continue;
    mergeStats(byConfig, row.key, undefined, {
      key: row.key,
      taskCount: Number(row.taskCount ?? 0),
      pointsConsumed: Number(row.pointsConsumed ?? 0),
      upstreamCost: Number(row.upstreamCost ?? 0),
    });
  }

  return { days, byMethod, byConfig };
}
