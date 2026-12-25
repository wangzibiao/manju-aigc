import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { orders, packages, pointLogs, users } from "@/server/db/schema";
import { createPackageOrder, getPaymentOrder } from "@/server/payments";

import { TestContext } from "./helpers";

const ctx = new TestContext();

let payer: typeof users.$inferSelect;
let stranger: typeof users.$inferSelect;
let packageId: number;

beforeAll(async () => {
  payer = await ctx.createUser("payer");
  stranger = await ctx.createUser("stranger");
  const pack = await ctx.createPackage(100, 990, { bonusPoints: 20, channelPriceCents: 899 });
  packageId = pack.id;
}, 60_000);

afterAll(async () => {
  await ctx.cleanup();
});

describe("充值下单与结算", () => {
  it("创建订单：赠点与渠道价生效，初始状态 pending", async () => {
    const order = (await createPackageOrder(payer, packageId, "wechat")) as {
      order_no: string;
      points: number;
      amount: number;
      status: string;
    };

    expect(order.status).toBe("pending");
    expect(order.points).toBe(120);
    expect(order.amount).toBe(899);

    const [row] = await db.select().from(orders).where(eq(orders.orderNo, order.order_no));
    expect(row).toMatchObject({ userId: payer.id, packageId, status: "pending", points: 120 });
  });

  it("他人无法查询该订单", async () => {
    const order = (await createPackageOrder(payer, packageId, "alipay")) as { order_no: string };
    await expect(getPaymentOrder(order.order_no, stranger.id)).rejects.toThrow("订单不存在");
  });

  it("到结算时间后自动标记支付成功、加点并记流水，且重复查询不重复加点", async () => {
    const order = (await createPackageOrder(payer, packageId, "wechat")) as { order_no: string };

    await db
      .update(orders)
      .set({ createTime: new Date(Date.now() - 6_000) })
      .where(eq(orders.orderNo, order.order_no));

    const settled = (await getPaymentOrder(order.order_no, payer.id)) as { status: string };
    expect(settled.status).toBe("paid");

    const [userRow] = await db.select({ points: users.points }).from(users).where(eq(users.id, payer.id));
    expect(userRow.points).toBe(120);

    const logs = await db
      .select()
      .from(pointLogs)
      .where(and(eq(pointLogs.userId, payer.id), eq(pointLogs.refId, order.order_no)));
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ scene: "recharge", refType: "order", points: 120, balance: 120 });

    // 已支付订单再次查询应直接返回，不会重复加点
    await getPaymentOrder(order.order_no, payer.id);
    const [again] = await db.select({ points: users.points }).from(users).where(eq(users.id, payer.id));
    expect(again.points).toBe(120);

    const [orderRow] = await db.select().from(orders).where(eq(orders.orderNo, order.order_no));
    expect(orderRow.paidAt).not.toBeNull();
  });

  it("已下架套餐不能下单", async () => {
    const offline = await ctx.createPackage(50, 500);
    await db.update(packages).set({ status: 0 }).where(eq(packages.id, offline.id));

    await expect(createPackageOrder(payer, offline.id, "wechat")).rejects.toThrow("套餐已下架");
  });
});
