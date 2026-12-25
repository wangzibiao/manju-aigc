import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import { db, notifications } from "@/server/db";

export type NotificationType = "task" | "review" | "system" | "balance" | "activity";

export type NotificationItem = {
  id: number;
  type: string;
  title: string;
  content: string;
  link: string;
  read: boolean;
  createTime: string;
};

export type NotificationListResult = {
  items: NotificationItem[];
  total: number;
  page: number;
  pageSize: number;
  unread: number;
};

export type CreateNotificationInput = {
  externalUserId: string;
  type: NotificationType;
  title: string;
  content?: string;
  link?: string;
};

export type NotificationFilters = {
  unreadOnly: boolean;
  page: number;
  pageSize: number;
};

function cleanString(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export async function createNotifications(inputs: CreateNotificationInput[]): Promise<void> {
  const rows = inputs
    .filter((item) => item.externalUserId && item.title.trim())
    .map((item) => ({
      externalUserId: item.externalUserId,
      type: item.type,
      title: cleanString(item.title, 255),
      content: cleanString(item.content, 2000) || null,
      link: cleanString(item.link, 512) || null,
    }));

  if (!rows.length) return;
  await db.insert(notifications).values(rows);
}

export async function listNotifications(
  externalUserId: string,
  filters: NotificationFilters,
): Promise<NotificationListResult> {
  const whereUnread = and(
    eq(notifications.externalUserId, externalUserId),
    isNull(notifications.readAt),
  );

  const [rows, totalRows, unreadRows] = await Promise.all([
    db
      .select()
      .from(notifications)
      .where(filters.unreadOnly ? whereUnread : eq(notifications.externalUserId, externalUserId))
      .orderBy(desc(notifications.createTime), desc(notifications.id))
      .limit(filters.pageSize)
      .offset((filters.page - 1) * filters.pageSize),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(notifications)
      .where(filters.unreadOnly ? whereUnread : eq(notifications.externalUserId, externalUserId)),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(notifications)
      .where(whereUnread),
  ]);

  return {
    items: rows.map((row) => ({
      id: row.id,
      type: row.type,
      title: row.title,
      content: row.content ?? "",
      link: row.link ?? "",
      read: Boolean(row.readAt),
      createTime: row.createTime.toISOString(),
    })),
    total: totalRows[0]?.count ?? 0,
    page: filters.page,
    pageSize: filters.pageSize,
    unread: unreadRows[0]?.count ?? 0,
  };
}

export async function markNotificationsRead(
  externalUserId: string,
  ids?: number[],
): Promise<number> {
  const scope =
    ids && ids.length
      ? and(
          eq(notifications.externalUserId, externalUserId),
          inArray(notifications.id, ids),
          isNull(notifications.readAt),
        )
      : and(eq(notifications.externalUserId, externalUserId), isNull(notifications.readAt));

  const updated = await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(scope)
    .returning({ id: notifications.id });

  return updated.length;
}
