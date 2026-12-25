import { and, desc, eq, sql } from "drizzle-orm";

import { recordAudit } from "@/server/audit";
import { db, orderSupplements } from "@/server/db";
import { remoteAdminRequest } from "@/server/remote-admin";

function toSeconds(date: Date | null | undefined): number {
  return date ? Math.floor(date.getTime() / 1000) : 0;
}

export type OrderSupplementView = {
  id: number;
  orderNo: string;
  userId: string;
  agentId: string;
  points: number;
  amountCents: number;
  reason: string;
  adminId: string;
  createTime: number;
};

function supplementView(row: typeof orderSupplements.$inferSelect): OrderSupplementView {
  return {
    id: row.id,
    orderNo: row.orderNo,
    userId: row.userId,
    agentId: row.agentId ?? "",
    points: row.points,
    amountCents: Number(row.amountCents ?? 0),
    reason: row.reason,
    adminId: row.adminId,
    createTime: toSeconds(row.createTime),
  };
}

export async function listOrderSupplements(options: {
  page: number;
  pageSize: number;
  orderNo?: string;
  userId?: string;
}) {
  const page = Math.max(1, options.page);
  const pageSize = Math.min(100, Math.max(1, options.pageSize));
  const conditions = [];
  const orderNo = (options.orderNo ?? "").trim();
  if (orderNo) conditions.push(eq(orderSupplements.orderNo, orderNo));
  const userId = (options.userId ?? "").trim();
  if (userId) conditions.push(eq(orderSupplements.userId, userId));
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [rows, totals] = await Promise.all([
    db
      .select()
      .from(orderSupplements)
      .where(where)
      .orderBy(desc(orderSupplements.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ value: sql<number>`count(*)::int` }).from(orderSupplements).where(where),
  ]);

  return {
    items: rows.map(supplementView),
    total: Number(totals[0]?.value ?? 0),
    page,
    pageSize,
  };
}

async function readUserPoints(request: Request, userId: number): Promise<number | null> {
  try {
    const user = await remoteAdminRequest<Record<string, unknown>>(request, `/admin/users/${userId}`);
    const value = Number(user?.points);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

export async function createOrderSupplement(
  request: Request,
  adminId: string,
  input: {
    orderNo: string;
    userId: number;
    agentId?: string;
    points: number;
    amountCents: number;
    reason: string;
  },
): Promise<OrderSupplementView> {
  const orderNo = input.orderNo.trim();
  if (!orderNo) throw new Error("订单号不能为空");
  if (!Number.isInteger(input.userId) || input.userId <= 0) throw new Error("用户 ID 不合法");
  if (!Number.isInteger(input.points) || input.points <= 0) throw new Error("补单点数必须是正整数");
  if (input.points > 1_000_000) throw new Error("单次补单点数过大");
  if (!Number.isInteger(input.amountCents) || input.amountCents < 0) throw new Error("补单金额不合法");
  const reason = input.reason.trim().slice(0, 200);
  if (!reason) throw new Error("请填写补单原因");

  const beforePoints = await readUserPoints(request, input.userId);
  const remark = `订单补单 ${orderNo}：${reason}`;

  try {
    await remoteAdminRequest<unknown>(request, `/admin/users/${input.userId}/points`, {
      method: "POST",
      body: { points: input.points, remark },
    });
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "补单调点失败");
  }

  const afterPoints = await readUserPoints(request, input.userId);

  const [row] = await db
    .insert(orderSupplements)
    .values({
      orderNo,
      userId: String(input.userId),
      agentId: (input.agentId ?? "").trim() || null,
      points: input.points,
      amountCents: input.amountCents,
      reason,
      adminId,
    })
    .returning();

  await recordAudit({
    adminId,
    action: "order.supplement",
    targetType: "order",
    targetId: orderNo,
    before: { points: beforePoints },
    after: {
      points: afterPoints,
      delta: input.points,
      amountCents: input.amountCents,
      userId: input.userId,
      remark,
    },
    ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
  });

  return supplementView(row);
}


