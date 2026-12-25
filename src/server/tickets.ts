import { and, desc, eq, isNull, lt, or, sql } from "drizzle-orm";

import { recordAudit } from "@/server/audit";
import { db, ticketMessages, tickets } from "@/server/db";
import { createNotifications } from "@/server/notifications";

export const TICKET_STATUSES = ["open", "pending", "resolved", "closed"] as const;
export const TICKET_CATEGORIES = ["account", "points", "payment", "generation", "agent", "other"] as const;

const OVERDUE_HOURS = 24;

export type TicketView = {
  id: number;
  userId: string;
  username: string;
  category: string;
  subject: string;
  content: string;
  status: string;
  priority: string;
  assignedAdminId: string;
  assignedName: string;
  firstResponseTime: number;
  lastReplyTime: number;
  closedTime: number;
  createTime: number;
  updateTime: number;
  overdue: boolean;
  firstResponseSeconds: number;
};

export type TicketMessageView = {
  id: number;
  senderType: string;
  senderId: string;
  senderName: string;
  content: string;
  createTime: number;
};

function toSeconds(date: Date | null | undefined): number {
  return date ? Math.floor(date.getTime() / 1000) : 0;
}

function ticketView(row: typeof tickets.$inferSelect): TicketView {
  const firstResponseSeconds =
    row.firstResponseAt && row.createTime
      ? Math.max(0, Math.floor((row.firstResponseAt.getTime() - row.createTime.getTime()) / 1000))
      : 0;
  const overdue =
    (row.status === "open" || row.status === "pending") &&
    !row.firstResponseAt &&
    Date.now() - row.createTime.getTime() > OVERDUE_HOURS * 3600 * 1000;

  return {
    id: row.id,
    userId: row.externalUserId,
    username: row.userUsername,
    category: row.category,
    subject: row.subject,
    content: row.content,
    status: row.status,
    priority: row.priority,
    assignedAdminId: row.assignedAdminId,
    assignedName: row.assignedName,
    firstResponseTime: toSeconds(row.firstResponseAt),
    lastReplyTime: toSeconds(row.lastReplyAt),
    closedTime: toSeconds(row.closedAt),
    createTime: toSeconds(row.createTime),
    updateTime: toSeconds(row.updateTime),
    overdue,
    firstResponseSeconds,
  };
}

function messageView(row: typeof ticketMessages.$inferSelect): TicketMessageView {
  return {
    id: row.id,
    senderType: row.senderType,
    senderId: row.senderId,
    senderName: row.senderName,
    content: row.content,
    createTime: toSeconds(row.createTime),
  };
}

function clean(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export async function createTicket(
  userId: number,
  username: string,
  input: { subject?: unknown; content?: unknown; category?: unknown; priority?: unknown },
): Promise<TicketView> {
  const subject = clean(input.subject, 255);
  const content = clean(input.content, 5000);
  if (!subject) throw new Error("请填写工单标题");
  if (content.length < 5) throw new Error("请描述遇到的问题（至少 5 个字）");

  const category = TICKET_CATEGORIES.includes(String(input.category) as (typeof TICKET_CATEGORIES)[number])
    ? String(input.category)
    : "other";
  const priority = ["low", "normal", "high"].includes(String(input.priority))
    ? String(input.priority)
    : "normal";

  const [row] = await db
    .insert(tickets)
    .values({
      externalUserId: String(userId),
      userUsername: username.slice(0, 128),
      category,
      subject,
      content,
      priority,
    })
    .returning();

  await db.insert(ticketMessages).values({
    ticketId: row.id,
    senderType: "user",
    senderId: String(userId),
    senderName: username.slice(0, 128),
    content,
  });

  return ticketView(row);
}

export async function listUserTickets(
  userId: number,
  options: { page: number; pageSize: number },
) {
  const page = Math.max(1, options.page);
  const pageSize = Math.min(50, Math.max(1, options.pageSize));

  const [rows, totals] = await Promise.all([
    db
      .select()
      .from(tickets)
      .where(eq(tickets.externalUserId, String(userId)))
      .orderBy(desc(tickets.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db
      .select({ value: sql<number>`count(*)::int` })
      .from(tickets)
      .where(eq(tickets.externalUserId, String(userId))),
  ]);

  return {
    items: rows.map(ticketView),
    total: Number(totals[0]?.value ?? 0),
    page,
    pageSize,
  };
}

export async function getTicketDetail(
  ticketId: number,
  options: { userId?: number; admin?: boolean },
): Promise<{ ticket: TicketView; messages: TicketMessageView[] }> {
  const [row] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
  if (!row) throw new Error("工单不存在");
  if (!options.admin && options.userId && row.externalUserId !== String(options.userId)) {
    throw new Error("无权查看该工单");
  }

  const messages = await db
    .select()
    .from(ticketMessages)
    .where(eq(ticketMessages.ticketId, ticketId))
    .orderBy(ticketMessages.id);

  return { ticket: ticketView(row), messages: messages.map(messageView) };
}

async function loadTicket(ticketId: number) {
  const [row] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
  if (!row) throw new Error("工单不存在");
  return row;
}

/** 用户或管理员回复；管理员首次回复写入首响时间并通知用户。 */
export async function replyTicket(input: {
  ticketId: number;
  senderType: "user" | "admin";
  senderId: string;
  senderName: string;
  content: string;
  userId?: number;
  adminId?: string;
}): Promise<{ ticket: TicketView; message: TicketMessageView }> {
  const ticket = await loadTicket(input.ticketId);
  if (input.senderType === "user" && input.userId && ticket.externalUserId !== String(input.userId)) {
    throw new Error("无权回复该工单");
  }
  if (ticket.status === "closed") throw new Error("工单已关闭，请新建工单");

  const content = clean(input.content, 5000);
  if (!content) throw new Error("回复内容不能为空");

  const [message] = await db
    .insert(ticketMessages)
    .values({
      ticketId: ticket.id,
      senderType: input.senderType,
      senderId: input.senderId.slice(0, 64),
      senderName: input.senderName.slice(0, 128),
      content,
    })
    .returning();

  const now = new Date();
  const [updated] = await db
    .update(tickets)
    .set({
      status: "pending",
      lastReplyAt: now,
      updateTime: now,
      ...(input.senderType === "admin" && !ticket.firstResponseAt
        ? { firstResponseAt: now }
        : {}),
      ...(input.senderType === "admin" && !ticket.assignedAdminId
        ? { assignedAdminId: input.senderId.slice(0, 64), assignedName: input.senderName.slice(0, 128) }
        : {}),
    })
    .where(eq(tickets.id, ticket.id))
    .returning();

  if (input.senderType === "admin") {
    await createNotifications([
      {
        externalUserId: ticket.externalUserId,
        type: "system",
        title: "工单有新回复",
        content: `${ticket.subject}：${content.slice(0, 120)}`,
        link: "/tickets",
      },
    ]);
  }

  return { ticket: ticketView(updated), message: messageView(message) };
}

export async function assignTicket(
  adminId: string,
  adminName: string,
  input: { ticketId: number; assigneeId: string; assigneeName: string },
): Promise<TicketView> {
  const [row] = await db
    .update(tickets)
    .set({
      assignedAdminId: input.assigneeId,
      assignedName: input.assigneeName,
      updateTime: new Date(),
    })
    .where(eq(tickets.id, input.ticketId))
    .returning();
  if (!row) throw new Error("工单不存在");

  await recordAudit({
    adminId,
    action: "ticket.assign",
    targetType: "ticket",
    targetId: String(input.ticketId),
    after: { assigneeId: input.assigneeId, assigneeName: input.assigneeName, by: adminName },
  });

  return ticketView(row);
}

export async function setTicketStatus(
  adminId: string,
  input: { ticketId: number; status: "open" | "pending" | "resolved" | "closed" },
): Promise<TicketView> {
  const now = new Date();
  const [row] = await db
    .update(tickets)
    .set({
      status: input.status,
      closedAt: input.status === "closed" ? now : null,
      updateTime: now,
    })
    .where(eq(tickets.id, input.ticketId))
    .returning();
  if (!row) throw new Error("工单不存在");

  await recordAudit({
    adminId,
    action: `ticket.${input.status}`,
    targetType: "ticket",
    targetId: String(input.ticketId),
  });

  return ticketView(row);
}

export async function closeTicketByUser(userId: number, ticketId: number): Promise<TicketView> {
  const ticket = await loadTicket(ticketId);
  if (ticket.externalUserId !== String(userId)) throw new Error("无权关闭该工单");

  const [row] = await db
    .update(tickets)
    .set({ status: "closed", closedAt: new Date(), updateTime: new Date() })
    .where(eq(tickets.id, ticketId))
    .returning();

  return ticketView(row);
}

export async function listAdminTickets(options: {
  page: number;
  pageSize: number;
  status?: string;
  keyword?: string;
  assignedAdminId?: string;
  overdueOnly?: boolean;
}) {
  const page = Math.max(1, options.page);
  const pageSize = Math.min(100, Math.max(1, options.pageSize));
  const conditions = [];

  if (options.status && TICKET_STATUSES.includes(options.status as (typeof TICKET_STATUSES)[number])) {
    conditions.push(eq(tickets.status, options.status));
  }
  if (options.assignedAdminId) {
    conditions.push(eq(tickets.assignedAdminId, options.assignedAdminId));
  }
  if (options.overdueOnly) {
    const deadline = new Date(Date.now() - OVERDUE_HOURS * 3600 * 1000);
    conditions.push(
      and(
        or(eq(tickets.status, "open"), eq(tickets.status, "pending")),
        isNull(tickets.firstResponseAt),
        lt(tickets.createTime, deadline),
      ),
    );
  }
  const keyword = (options.keyword ?? "").trim();
  if (keyword) {
    const like = `%${keyword}%`;
    conditions.push(
      or(
        sql`${tickets.subject} ilike ${like}`,
        sql`${tickets.userUsername} ilike ${like}`,
        sql`${tickets.externalUserId} = ${keyword}`,
      ),
    );
  }

  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [rows, totals, statsRows] = await Promise.all([
    db
      .select()
      .from(tickets)
      .where(where)
      .orderBy(desc(tickets.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ value: sql<number>`count(*)::int` }).from(tickets).where(where),
    db
      .select({
        open: sql<number>`count(*) filter (where ${tickets.status} = 'open')::int`,
        pending: sql<number>`count(*) filter (where ${tickets.status} = 'pending')::int`,
        resolved: sql<number>`count(*) filter (where ${tickets.status} = 'resolved')::int`,
        closed: sql<number>`count(*) filter (where ${tickets.status} = 'closed')::int`,
        overdue: sql<number>`count(*) filter (where ${tickets.status} in ('open','pending') and ${tickets.firstResponseAt} is null and ${tickets.createTime} < now() - interval '24 hours')::int`,
        avgFirstResponse: sql<number>`coalesce(avg(extract(epoch from (${tickets.firstResponseAt} - ${tickets.createTime}))) filter (where ${tickets.firstResponseAt} is not null), 0)::int`,
      })
      .from(tickets),
  ]);

  const stats = statsRows[0];

  return {
    items: rows.map(ticketView),
    total: Number(totals[0]?.value ?? 0),
    page,
    pageSize,
    stats: {
      open: Number(stats?.open ?? 0),
      pending: Number(stats?.pending ?? 0),
      resolved: Number(stats?.resolved ?? 0),
      closed: Number(stats?.closed ?? 0),
      overdue: Number(stats?.overdue ?? 0),
      avgFirstResponseSeconds: Number(stats?.avgFirstResponse ?? 0),
    },
  };
}
