import { and, desc, eq, gte, isNull, lt, lte, or, sql } from "drizzle-orm";

import { recordAudit } from "@/server/audit";
import { couponRedemptions, coupons, db } from "@/server/db";

function toSeconds(date: Date | null | undefined): number {
  return date ? Math.floor(date.getTime() / 1000) : 0;
}

export type CouponView = {
  id: number;
  name: string;
  type: string;
  value: number;
  thresholdCents: number;
  startTime: number;
  endTime: number;
  status: number;
  total: number;
  used: number;
  createTime: number;
  updateTime: number;
};

export type RedemptionView = {
  id: number;
  couponId: number;
  couponName: string;
  externalUserId: string;
  orderNo: string;
  amountCents: number;
  discountCents: number;
  status: string;
  createTime: number;
};

function couponView(row: typeof coupons.$inferSelect): CouponView {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    value: row.value,
    thresholdCents: Number(row.thresholdCents ?? 0),
    startTime: toSeconds(row.startTime),
    endTime: toSeconds(row.endTime),
    status: row.status,
    total: row.total,
    used: row.used,
    createTime: toSeconds(row.createTime),
    updateTime: toSeconds(row.updateTime),
  };
}

type CouponInput = {
  name?: unknown;
  type?: unknown;
  value?: unknown;
  thresholdCents?: unknown;
  startTime?: unknown;
  endTime?: unknown;
  status?: unknown;
  total?: unknown;
};

function parseDate(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function normalizeCouponInput(input: CouponInput) {
  const name = String(input.name ?? "").trim().slice(0, 128);
  if (!name) throw new Error("请填写优惠券名称");

  const type = input.type === "points" ? "points" : "discount";
  const value = Number(input.value ?? 0);
  if (!Number.isInteger(value) || value <= 0 || value > 10_000) throw new Error("优惠值必须是正整数");
  if (type === "discount" && value > 100) throw new Error("折扣百分比不能超过 100");

  const thresholdCents = Math.max(0, Math.round(Number(input.thresholdCents ?? 0) || 0));
  const startTime = parseDate(input.startTime);
  const endTime = parseDate(input.endTime);
  if (startTime && endTime && startTime.getTime() >= endTime.getTime()) {
    throw new Error("结束时间必须晚于开始时间");
  }

  const status = Number(input.status ?? 1) === 0 ? 0 : 1;
  const total = Math.max(0, Math.round(Number(input.total ?? 0) || 0));

  return { name, type, value, thresholdCents, startTime, endTime, status, total };
}

export async function listCoupons(): Promise<CouponView[]> {
  const rows = await db.select().from(coupons).orderBy(desc(coupons.id));
  return rows.map(couponView);
}

export async function createCoupon(adminId: string, input: CouponInput): Promise<CouponView> {
  const values = normalizeCouponInput(input);
  const [row] = await db.insert(coupons).values(values).returning();

  await recordAudit({
    adminId,
    action: "coupon.create",
    targetType: "coupon",
    targetId: String(row.id),
    after: values,
  });

  return couponView(row);
}

export async function updateCoupon(
  adminId: string,
  id: number,
  input: CouponInput,
): Promise<CouponView> {
  const values = normalizeCouponInput(input);
  const [row] = await db
    .update(coupons)
    .set({ ...values, updateTime: new Date() })
    .where(eq(coupons.id, id))
    .returning();
  if (!row) throw new Error("优惠券不存在");

  await recordAudit({
    adminId,
    action: "coupon.update",
    targetType: "coupon",
    targetId: String(id),
    after: values,
  });

  return couponView(row);
}

export async function deleteCoupon(adminId: string, id: number): Promise<void> {
  const [row] = await db.delete(coupons).where(eq(coupons.id, id)).returning();
  if (!row) throw new Error("优惠券不存在");
  await recordAudit({
    adminId,
    action: "coupon.delete",
    targetType: "coupon",
    targetId: String(id),
    before: couponView(row),
  });
}

export async function listRedemptions(options: {
  page: number;
  pageSize: number;
  couponId?: number;
  status?: string;
  keyword?: string;
}) {
  const page = Math.max(1, options.page);
  const pageSize = Math.min(100, Math.max(1, options.pageSize));
  const conditions = [];
  if (options.couponId) conditions.push(eq(couponRedemptions.couponId, options.couponId));
  if (options.status) conditions.push(eq(couponRedemptions.status, options.status));
  if (options.keyword) {
    conditions.push(
      or(
        eq(couponRedemptions.externalUserId, options.keyword),
        eq(couponRedemptions.orderNo, options.keyword),
      ),
    );
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [rows, totals] = await Promise.all([
    db
      .select({ redemption: couponRedemptions, couponName: coupons.name })
      .from(couponRedemptions)
      .leftJoin(coupons, eq(couponRedemptions.couponId, coupons.id))
      .where(where)
      .orderBy(desc(couponRedemptions.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ value: sql<number>`count(*)::int` }).from(couponRedemptions).where(where),
  ]);

  const items: RedemptionView[] = rows.map(({ redemption, couponName }) => ({
    id: redemption.id,
    couponId: redemption.couponId,
    couponName: couponName ?? `优惠券 #${redemption.couponId}`,
    externalUserId: redemption.externalUserId,
    orderNo: redemption.orderNo,
    amountCents: Number(redemption.amountCents ?? 0),
    discountCents: Number(redemption.discountCents ?? 0),
    status: redemption.status,
    createTime: toSeconds(redemption.createTime),
  }));

  return { items, total: Number(totals[0]?.value ?? 0), page, pageSize };
}

const REDEMPTION_STATUSES = new Set(["claimed", "used", "void"]);

export async function reviewRedemption(
  adminId: string,
  input: { id: number; status: string; remark?: string },
): Promise<RedemptionView> {
  const status = REDEMPTION_STATUSES.has(input.status) ? input.status : "";
  if (!status) throw new Error("核销状态不合法");

  const [row] = await db
    .update(couponRedemptions)
    .set({ status })
    .where(eq(couponRedemptions.id, input.id))
    .returning();
  if (!row) throw new Error("核销记录不存在");

  await recordAudit({
    adminId,
    action: "coupon.redemption.review",
    targetType: "coupon_redemption",
    targetId: String(input.id),
    after: { status, remark: input.remark ?? "" },
  });

  const [coupon] = await db
    .select({ name: coupons.name })
    .from(coupons)
    .where(eq(coupons.id, row.couponId))
    .limit(1);

  return {
    id: row.id,
    couponId: row.couponId,
    couponName: coupon?.name ?? `优惠券 #${row.couponId}`,
    externalUserId: row.externalUserId,
    orderNo: row.orderNo,
    amountCents: Number(row.amountCents ?? 0),
    discountCents: Number(row.discountCents ?? 0),
    status: row.status,
    createTime: toSeconds(row.createTime),
  };
}

/** 前台可见：启用中、在有效期内；不包含已领完的券。 */
export async function publicCoupons(userId: number | null): Promise<CouponView[]> {
  const now = new Date();
  const rows = await db
    .select()
    .from(coupons)
    .where(
      and(
        eq(coupons.status, 1),
        or(isNull(coupons.startTime), lte(coupons.startTime, now)),
        or(isNull(coupons.endTime), gte(coupons.endTime, now)),
        or(eq(coupons.total, 0), lt(coupons.used, coupons.total)),
      ),
    )
    .orderBy(desc(coupons.id));

  if (!userId) return rows.map(couponView);

  const claimed = await db
    .select({ couponId: couponRedemptions.couponId })
    .from(couponRedemptions)
    .where(eq(couponRedemptions.externalUserId, String(userId)));
  const claimedIds = new Set(claimed.map((item) => item.couponId));

  return rows
    .filter((row) => !claimedIds.has(row.id))
    .map(couponView);
}

export async function listUserRedemptions(userId: number): Promise<RedemptionView[]> {
  const rows = await db
    .select({ redemption: couponRedemptions, couponName: coupons.name })
    .from(couponRedemptions)
    .leftJoin(coupons, eq(couponRedemptions.couponId, coupons.id))
    .where(eq(couponRedemptions.externalUserId, String(userId)))
    .orderBy(desc(couponRedemptions.id))
    .limit(100);

  return rows.map(({ redemption, couponName }) => ({
    id: redemption.id,
    couponId: redemption.couponId,
    couponName: couponName ?? `优惠券 #${redemption.couponId}`,
    externalUserId: redemption.externalUserId,
    orderNo: redemption.orderNo,
    amountCents: Number(redemption.amountCents ?? 0),
    discountCents: Number(redemption.discountCents ?? 0),
    status: redemption.status,
    createTime: toSeconds(redemption.createTime),
  }));
}

export async function claimCoupon(userId: number, couponId: number): Promise<RedemptionView> {
  const [coupon] = await db.select().from(coupons).where(eq(coupons.id, couponId)).limit(1);
  if (!coupon) throw new Error("优惠券不存在");
  if (coupon.status !== 1) throw new Error("优惠券已停用");

  const now = Date.now();
  if (coupon.startTime && coupon.startTime.getTime() > now) throw new Error("优惠券尚未开始");
  if (coupon.endTime && coupon.endTime.getTime() < now) throw new Error("优惠券已过期");

  const [existing] = await db
    .select({ id: couponRedemptions.id })
    .from(couponRedemptions)
    .where(
      and(
        eq(couponRedemptions.couponId, couponId),
        eq(couponRedemptions.externalUserId, String(userId)),
      ),
    )
    .limit(1);
  if (existing) throw new Error("你已经领取过该优惠券");

  const quotaCondition =
    coupon.total > 0 ? and(eq(coupons.id, couponId), lt(coupons.used, coupons.total)) : eq(coupons.id, couponId);
  const [updated] = await db
    .update(coupons)
    .set({ used: sql`${coupons.used} + 1`, updateTime: new Date() })
    .where(quotaCondition)
    .returning();
  if (!updated) throw new Error("优惠券已领完");

  const [row] = await db
    .insert(couponRedemptions)
    .values({
      couponId,
      externalUserId: String(userId),
      status: "claimed",
    })
    .returning();

  return {
    id: row.id,
    couponId: row.couponId,
    couponName: coupon.name,
    externalUserId: row.externalUserId,
    orderNo: row.orderNo,
    amountCents: Number(row.amountCents ?? 0),
    discountCents: Number(row.discountCents ?? 0),
    status: row.status,
    createTime: toSeconds(row.createTime),
  };
}
