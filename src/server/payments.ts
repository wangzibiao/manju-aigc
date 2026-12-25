import { and, eq, sql } from "drizzle-orm";

import {
  alipayPagePayUrl,
  alipayPrecreate,
  alipayQueryTrade,
  verifyAlipayNotify,
  yuanToCents,
  type AlipayRuntimeConfig,
} from "@/server/alipay";
import { db } from "@/server/db";
import { orders, packageExtras, packages, pointLogs, users } from "@/server/db/schema";
import { getAlipayRuntime } from "@/server/payment-config";
import type { UserRow } from "@/server/user-store";

export type PaymentMethod = { key: string; label: string; desc: string };

const METHODS: PaymentMethod[] = [
  { key: "wechat", label: "微信支付", desc: "扫码支付，点数实时到账" },
  { key: "alipay", label: "支付宝", desc: "扫码或跳转收银台，点数实时到账" },
];

/** 未配置真实渠道时的本地模拟结算：订单创建 5 秒后自动标记支付成功。 */
const SETTLE_DELAY_MS = 5_000;
/** 真实渠道轮询主动查单的最小间隔，避免每次前端轮询都打支付宝。 */
const QUERY_INTERVAL_MS = 5_000;

/** 单进程查单节流；重启后丢失只会多查一次，不影响正确性。 */
const lastQueryAt = new Map<string, number>();

export function listPaymentMethods(): PaymentMethod[] {
  return METHODS;
}

function createOrderNo(): string {
  const stamp = new Date().toISOString().replace(/[-T:.Z]/g, "").slice(0, 14);
  const random = Math.floor(Math.random() * 1_000_000)
    .toString()
    .padStart(6, "0");
  return `MJ${stamp}${random}`;
}

function asMeta(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** 支付宝配置启用时走真实下单；未配置时保持本地模拟，便于当前环境继续可用。 */
async function loadAlipay(): Promise<AlipayRuntimeConfig | null> {
  try {
    return await getAlipayRuntime();
  } catch {
    return null;
  }
}

export async function createPackageOrder(
  user: UserRow,
  packageId: number,
  channel: string,
): Promise<Record<string, unknown>> {
  const id = Math.round(packageId);
  if (!Number.isInteger(id) || id <= 0) throw new Error("套餐不存在");

  const rows = await db.select().from(packages).where(eq(packages.id, id)).limit(1);
  const item = rows[0];
  if (!item || item.status !== 1) throw new Error("套餐已下架");

  const extraRows = await db
    .select()
    .from(packageExtras)
    .where(eq(packageExtras.packageId, id))
    .limit(1);
  const extra = extraRows[0];
  const bonus = extra?.bonusPoints ?? 0;
  const points = Math.max(0, item.points + bonus);
  const amountCents =
    extra && extra.channelPriceCents > 0 ? extra.channelPriceCents : item.price;

  const orderNo = createOrderNo();
  const paymentChannel = channel.trim().slice(0, 32) || "wechat";
  const meta: Record<string, unknown> = {};

  if (paymentChannel === "alipay") {
    const alipay = await loadAlipay();
    if (alipay) {
      const totalAmount = (amountCents / 100).toFixed(2);
      const products: string[] = [];
      const errors: string[] = [];
      if (alipay.products.includes("qr")) {
        try {
          const created = await alipayPrecreate(alipay, {
            outTradeNo: orderNo,
            totalAmount,
            subject: item.name,
          });
          meta.qr_code = created.qrCode;
          products.push("qr");
        } catch (error) {
          errors.push(error instanceof Error ? error.message : "扫码下单失败");
        }
      }
      if (alipay.products.includes("page")) {
        meta.pay_url = alipayPagePayUrl(alipay, {
          outTradeNo: orderNo,
          totalAmount,
          subject: item.name,
        });
        products.push("page");
      }
      // 两种产品都开时互不影响：一种失败仍可用另一种付款
      if (!products.length) {
        throw new Error(`支付宝下单失败：${errors[0] ?? "未配置支付产品"}`);
      }
      meta.products = products;
      meta.paid_via = "alipay";
    }
  }

  const [order] = await db
    .insert(orders)
    .values({
      orderNo,
      userId: user.id,
      packageId: id,
      packageName: item.name,
      points,
      amountCents,
      channel: paymentChannel,
      status: "pending",
      agentId: user.agentId,
      meta,
    })
    .returning();

  if (!order) throw new Error("创建订单失败");
  return toPaymentOrder(order);
}

export async function getPaymentOrder(
  orderNo: string,
  userId: number,
): Promise<Record<string, unknown>> {
  const rows = await db
    .select()
    .from(orders)
    .where(and(eq(orders.orderNo, orderNo), eq(orders.userId, userId)))
    .limit(1);
  let order = rows[0];
  if (!order) throw new Error("订单不存在");
  if (order.status === "pending") {
    order = order.channel === "alipay" ? await syncAlipayOrder(order) : await maybeSettle(order);
  }
  return toPaymentOrder(order);
}

/** 真实支付宝订单：按频率限制主动查单，成功后在同一事务里幂等加点。 */
async function syncAlipayOrder(order: typeof orders.$inferSelect): Promise<typeof orders.$inferSelect> {
  const alipay = await loadAlipay();
  if (!alipay) {
    // 真实下单过的订单不能回落到模拟结算，否则关掉渠道配置就会凭空加点
    return asMeta(order.meta).paid_via === "alipay" ? order : maybeSettle(order);
  }

  const now = Date.now();
  const last = lastQueryAt.get(order.orderNo) ?? 0;
  if (now - last < QUERY_INTERVAL_MS) return order;
  if (lastQueryAt.size > 10_000) lastQueryAt.clear();
  lastQueryAt.set(order.orderNo, now);

  try {
    const result = await alipayQueryTrade(alipay, order.orderNo);
    const tradeStatus = String(result.trade_status ?? "");
    if (tradeStatus === "TRADE_SUCCESS" || tradeStatus === "TRADE_FINISHED") {
      const paidCents = yuanToCents(result.total_amount);
      if (paidCents === order.amountCents) {
        lastQueryAt.delete(order.orderNo);
        return settleOrder(order, { tradeNo: String(result.trade_no ?? "") });
      }
    } else if (tradeStatus === "TRADE_CLOSED") {
      lastQueryAt.delete(order.orderNo);
      return closeOrder(order);
    }
  } catch {
    // 查单失败不阻塞轮询，下一轮继续
  }
  return order;
}

async function maybeSettle(order: typeof orders.$inferSelect) {
  if (order.status !== "pending") return order;
  if (Date.now() - order.createTime.getTime() < SETTLE_DELAY_MS) return order;
  return settleOrder(order);
}

async function settleOrder(
  order: typeof orders.$inferSelect,
  info: { tradeNo?: string; paidAt?: Date } = {},
) {
  if (order.status !== "pending") return order;

  return db.transaction(async (tx) => {
    const now = info.paidAt ?? new Date();
    const meta = {
      ...asMeta(order.meta),
      ...(info.tradeNo ? { trade_no: info.tradeNo } : {}),
      paid_via: info.tradeNo ? "alipay" : "simulated",
    };
    const rows = await tx
      .update(orders)
      .set({ status: "paid", paidAt: now, updateTime: now, meta })
      .where(and(eq(orders.id, order.id), eq(orders.status, "pending")))
      .returning();
    const paid = rows[0];
    if (!paid) return order;

    const userRows = await tx
      .select({ points: users.points })
      .from(users)
      .where(eq(users.id, order.userId))
      .for("update")
      .limit(1);
    if (!userRows.length) throw new Error("用户不存在");

    const balance = userRows[0].points + order.points;
    await tx
      .update(users)
      .set({ points: balance, updateTime: now })
      .where(eq(users.id, order.userId));
    await tx.insert(pointLogs).values({
      userId: order.userId,
      scene: "recharge",
      refType: "order",
      refId: order.orderNo,
      points: order.points,
      balance,
      remark: `充值 ${order.packageName}`,
    });

    return paid;
  });
}

async function closeOrder(order: typeof orders.$inferSelect) {
  if (order.status !== "pending") return order;
  const now = new Date();
  const [row] = await db
    .update(orders)
    .set({ status: "cancelled", updateTime: now })
    .where(and(eq(orders.id, order.id), eq(orders.status, "pending")))
    .returning();
  return row ?? order;
}

/** 支付宝异步通知：验签 → 校验 AppID/金额 → 幂等结算。 */
export async function handleAlipayNotify(
  form: URLSearchParams,
): Promise<{ ok: boolean; message: string }> {
  const alipay = await loadAlipay();
  if (!alipay) return { ok: false, message: "支付宝渠道未启用" };

  let params: Record<string, string>;
  try {
    params = verifyAlipayNotify(alipay.publicKey, form);
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "通知验签失败" };
  }
  if (params.app_id && params.app_id !== alipay.appId) {
    return { ok: false, message: "AppID 不匹配" };
  }

  const orderNo = params.out_trade_no ?? "";
  const rows = await db.select().from(orders).where(eq(orders.orderNo, orderNo)).limit(1);
  const order = rows[0];
  if (!order) return { ok: false, message: "订单不存在" };

  const tradeStatus = params.trade_status ?? "";
  if (tradeStatus !== "TRADE_SUCCESS" && tradeStatus !== "TRADE_FINISHED") {
    // 其它状态（如等待付款/已关闭）直接应答，避免支付宝重复通知
    return { ok: true, message: "ignored" };
  }
  if (yuanToCents(params.total_amount) !== order.amountCents) {
    return { ok: false, message: "订单金额不一致" };
  }

  await settleOrder(order, { tradeNo: params.trade_no });
  return { ok: true, message: "success" };
}


function toPaymentOrder(row: typeof orders.$inferSelect): Record<string, unknown> {
  const meta = asMeta(row.meta);
  return {
    order_no: row.orderNo,
    package_id: row.packageId,
    package_name: row.packageName,
    points: row.points,
    amount: row.amountCents,
    amount_yuan: (row.amountCents / 100).toFixed(2),
    channel: row.channel,
    channel_label: METHODS.find((item) => item.key === row.channel)?.label ?? row.channel,
    status: row.status,
    pay_url: String(meta.pay_url ?? ""),
    qr_code: String(meta.qr_code ?? ""),
    create_time: Math.floor(row.createTime.getTime() / 1000),
  };
}

/** 本地套餐列表（含扩展字段），供前台与后台复用。 */
export async function localPackages(includeOffline = false) {
  const rows = await db
    .select()
    .from(packages)
    .where(includeOffline ? sql`true` : eq(packages.status, 1))
    .orderBy(packages.sort, packages.id);

  const extras = await db.select().from(packageExtras);
  const map = new Map(extras.map((item) => [item.packageId, item]));

  return rows.map((row) => {
    const extra = map.get(row.id);
    return {
      id: row.id,
      name: row.name,
      points: row.points,
      price: row.price,
      remark: row.remark,
      virtual_product_id: row.virtualProductId,
      status: row.status,
      sort: row.sort,
      create_time: Math.floor(row.createTime.getTime() / 1000),
      update_time: Math.floor(row.updateTime.getTime() / 1000),
      bonus_points: extra?.bonusPoints ?? 0,
      valid_days: extra?.validDays ?? 0,
      recommended: extra?.recommended ?? false,
      channel_price: extra?.channelPriceCents ?? 0,
      extra: extra
        ? {
            packageId: extra.packageId,
            bonusPoints: extra.bonusPoints,
            validDays: extra.validDays,
            recommended: extra.recommended,
            channelPriceCents: extra.channelPriceCents,
            updateBy: extra.updateBy,
            updateTime: extra.updateTime.toISOString(),
          }
        : null,
    };
  });
}
