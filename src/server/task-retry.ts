import { and, desc, eq, sql } from "drizzle-orm";

import { db, taskRetryRequests } from "@/server/db";

export type RetryRequestStatus = "pending" | "done" | "cancelled";

export type RetryRequestItem = {
  id: number;
  taskId: number;
  kind: string;
  status: string;
  agentId: string;
  platform: string;
  taskType: string;
  sourceUrl: string;
  errorMessage: string;
  remark: string;
  requestedBy: string;
  handledBy: string;
  handledAt: string | null;
  createTime: string;
  updateTime: string;
};

function mapRow(row: typeof taskRetryRequests.$inferSelect): RetryRequestItem {
  return {
    id: Number(row.id),
    taskId: row.taskId,
    kind: row.kind,
    status: row.status,
    agentId: row.agentId,
    platform: row.platform,
    taskType: row.taskType,
    sourceUrl: row.sourceUrl ?? "",
    errorMessage: row.errorMessage ?? "",
    remark: row.remark,
    requestedBy: row.requestedBy,
    handledBy: row.handledBy,
    handledAt: row.handledAt ? row.handledAt.toISOString() : null,
    createTime: row.createTime.toISOString(),
    updateTime: row.updateTime.toISOString(),
  };
}

export async function listRetryRequests(params: {
  status: string;
  page: number;
  pageSize: number;
  agentId: number | null;
}) {
  const conditions = [];
  if (params.status) conditions.push(eq(taskRetryRequests.status, params.status));
  if (params.agentId !== null) {
    conditions.push(eq(taskRetryRequests.agentId, String(params.agentId)));
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(taskRetryRequests)
    .where(where);
  const total = Number(countRow?.count ?? 0);

  const rows = await db
    .select()
    .from(taskRetryRequests)
    .where(where)
    .orderBy(desc(taskRetryRequests.createTime))
    .limit(params.pageSize)
    .offset((params.page - 1) * params.pageSize);

  return {
    list: rows.map(mapRow),
    total,
    page: params.page,
    limit: params.pageSize,
    total_pages: Math.max(1, Math.ceil(total / params.pageSize)),
  };
}

export async function countPendingRetryRequests(agentId: number | null): Promise<number> {
  const conditions = [eq(taskRetryRequests.status, "pending")];
  if (agentId !== null) conditions.push(eq(taskRetryRequests.agentId, String(agentId)));
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(taskRetryRequests)
    .where(and(...conditions));
  return Number(row?.count ?? 0);
}

export async function createRetryRequest(input: {
  taskId: number;
  platform: string;
  taskType: string;
  sourceUrl: string;
  errorMessage: string;
  remark: string;
  requestedBy: string;
  agentId: number;
}) {
  const [existing] = await db
    .select()
    .from(taskRetryRequests)
    .where(
      and(
        eq(taskRetryRequests.taskId, input.taskId),
        eq(taskRetryRequests.kind, "parse"),
        eq(taskRetryRequests.status, "pending"),
        eq(taskRetryRequests.agentId, String(input.agentId)),
      ),
    )
    .limit(1);

  if (existing) {
    return { item: mapRow(existing), duplicated: true };
  }

  const [row] = await db
    .insert(taskRetryRequests)
    .values({
      taskId: input.taskId,
      kind: "parse",
      status: "pending",
      agentId: String(input.agentId),
      platform: input.platform,
      taskType: input.taskType,
      sourceUrl: input.sourceUrl,
      errorMessage: input.errorMessage,
      remark: input.remark,
      requestedBy: input.requestedBy,
    })
    .returning();

  return { item: mapRow(row), duplicated: false };
}

export async function handleRetryRequest(
  id: number,
  input: {
    status: Exclude<RetryRequestStatus, "pending">;
    remark: string;
    handledBy: string;
    agentId: number | null;
  },
) {
  const conditions = [eq(taskRetryRequests.id, id)];
  if (input.agentId !== null) {
    conditions.push(eq(taskRetryRequests.agentId, String(input.agentId)));
  }

  const [row] = await db
    .update(taskRetryRequests)
    .set({
      status: input.status,
      remark: input.remark,
      handledBy: input.handledBy,
      handledAt: new Date(),
      updateTime: new Date(),
    })
    .where(and(...conditions))
    .returning();

  if (!row) throw new Error("重试登记不存在或无权操作");
  return mapRow(row);
}
