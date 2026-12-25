import { generateKeyPairSync } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  buildSignContent,
  signWithRsa2,
  verifyAlipayNotify,
  verifyWithRsa2,
  yuanToCents,
} from "@/server/alipay";
import { db } from "@/server/db";
import { orders, paymentConfigs, pointLogs, users } from "@/server/db/schema";
import { paymentConfigView, savePaymentConfig } from "@/server/payment-config";
import { handleAlipayNotify } from "@/server/payments";
import { isSecretKeyConfigured } from "@/server/secret-crypto";

import { TestContext } from "./helpers";

const ctx = new TestContext();
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

const APP_ID = "2021000000000001";
const NOTIFY_URL = "https://example.com/api/front/pay/alipay/notify";

/** 通知参数与支付宝一致：除 sign/sign_type 外的全部字段参与 RSA2 签名。 */
function signedNotify(fields: Record<string, string>): URLSearchParams {
  const params: Record<string, string> = {
    app_id: APP_ID,
    sign_type: "RSA2",
    trade_status: "TRADE_SUCCESS",
    ...fields,
  };
  params.sign = signWithRsa2(buildSignContent(params, ["sign", "sign_type"]), privateKey);
  return new URLSearchParams(params);
}

/** 仅在没有既有支付配置时允许改写，避免破坏开发库里的真实配置。 */
let sandboxed = false;

describe("支付宝协议层", () => {
  it("RSA2 签名可验证，篡改后验签失败", () => {
    const content = "app_id=2021&method=alipay.trade.query";
    const signature = signWithRsa2(content, privateKey);
    expect(verifyWithRsa2(content, signature, publicKey)).toBe(true);
    expect(verifyWithRsa2(`${content}&x=1`, signature, publicKey)).toBe(false);
    expect(verifyWithRsa2(content, Buffer.from("bad").toString("base64"), publicKey)).toBe(false);
  });

  it("签名串按 key 升序拼接并跳过 sign", () => {
    const content = buildSignContent({ b: "2", a: "1", sign: "ignored", c: "" });
    expect(content).toBe("a=1&b=2&c=");
  });

  it("异步通知验签成功返回参数，缺少或错误签名被拒绝", () => {
    const form = signedNotify({ out_trade_no: "MJ1", total_amount: "9.90" });
    const params = verifyAlipayNotify(publicKey, form);
    expect(params.out_trade_no).toBe("MJ1");
    expect(params.sign).toBeUndefined();
    expect(params.sign_type).toBeUndefined();

    const tampered = signedNotify({ out_trade_no: "MJ1", total_amount: "9.90" });
    tampered.set("total_amount", "0.01");
    expect(() => verifyAlipayNotify(publicKey, tampered)).toThrow("验签失败");

    const missing = new URLSearchParams({ out_trade_no: "MJ1" });
    expect(() => verifyAlipayNotify(publicKey, missing)).toThrow("缺少签名");
  });

  it("金额字符串换算为分，非法值返回 -1", () => {
    expect(yuanToCents("9.90")).toBe(990);
    expect(yuanToCents("0.01")).toBe(1);
    expect(yuanToCents("abc")).toBe(-1);
    expect(yuanToCents(undefined)).toBe(-1);
  });
});

describe("支付配置后台读写", () => {
  beforeAll(async () => {
    const rows = await db
      .select({ channel: paymentConfigs.channel })
      .from(paymentConfigs)
      .where(eq(paymentConfigs.channel, "alipay"))
      .limit(1);
    sandboxed = rows.length === 0 && isSecretKeyConfigured();
    if (!sandboxed) return;
    await savePaymentConfig(
      {
        channel: "alipay",
        enabled: true,
        app_id: APP_ID,
        private_key: privateKey,
        public_key: publicKey,
        gateway: "https://openapi.alipay.com/gateway.do",
        notify_url: NOTIFY_URL,
        return_url: "https://example.com/account/orders",
        products: ["qr"],
      },
      "vitest",
    );
  }, 60_000);

  afterAll(async () => {
    if (sandboxed) {
      await db.delete(paymentConfigs).where(eq(paymentConfigs.channel, "alipay"));
    }
    await ctx.cleanup();
  });

  it("私钥只回传已配置标记，不泄露明文或密文", async (t) => {
    if (!sandboxed) return t.skip();
    const view = await paymentConfigView();
    const channel = view.channels.find((item) => item.channel === "alipay");
    expect(channel).toMatchObject({ enabled: true, app_id: APP_ID, has_private_key: true });
    const serialized = JSON.stringify(view);
    expect(channel).not.toHaveProperty("private_key");
    expect(channel).not.toHaveProperty("private_key_cipher");
    expect(serialized).not.toContain("PRIVATE KEY");
    expect(serialized).not.toContain("v1:");
  });

  it("启用时缺少必填项会被拒绝", async (t) => {
    if (!sandboxed) return t.skip();
    await expect(
      savePaymentConfig(
        { channel: "alipay", enabled: true, app_id: "", products: ["qr"] },
        "vitest",
      ),
    ).rejects.toThrow("AppID");
    await expect(
      savePaymentConfig(
        {
          channel: "alipay",
          enabled: true,
          app_id: APP_ID,
          public_key: publicKey,
          notify_url: "",
          products: ["qr"],
        },
        "vitest",
      ),
    ).rejects.toThrow("异步通知地址");
  });

  it("验签通过的通知幂等加点并记录交易号", async (t) => {
    if (!sandboxed) return t.skip();
    const user = await ctx.createUser("alipay_payer");
    const pack = await ctx.createPackage(50, 990);
    const orderNo = `ZZ${ctx.suffix}ALIPAY`;
    await db.insert(orders).values({
      orderNo,
      userId: user.id,
      packageId: pack.id,
      packageName: pack.name,
      points: 50,
      amountCents: 990,
      channel: "alipay",
      status: "pending",
      meta: { paid_via: "alipay" },
    });

    const result = await handleAlipayNotify(
      signedNotify({ out_trade_no: orderNo, total_amount: "9.90", trade_no: "20210000" }),
    );
    expect(result.ok).toBe(true);

    const [orderRow] = await db.select().from(orders).where(eq(orders.orderNo, orderNo));
    expect(orderRow.status).toBe("paid");
    expect(orderRow.meta).toMatchObject({ trade_no: "20210000" });

    const [userRow] = await db.select({ points: users.points }).from(users).where(eq(users.id, user.id));
    expect(userRow.points).toBe(50);

    // 重复通知：幂等返回成功但不重复加点
    const again = await handleAlipayNotify(
      signedNotify({ out_trade_no: orderNo, total_amount: "9.90", trade_no: "20210000" }),
    );
    expect(again.ok).toBe(true);
    const [userAgain] = await db.select({ points: users.points }).from(users).where(eq(users.id, user.id));
    expect(userAgain.points).toBe(50);
    const logs = await db
      .select()
      .from(pointLogs)
      .where(and(eq(pointLogs.userId, user.id), eq(pointLogs.refId, orderNo)));
    expect(logs).toHaveLength(1);
  });

  it("金额或 AppID 不一致时不结算", async (t) => {
    if (!sandboxed) return t.skip();
    const user = await ctx.createUser("alipay_guard");
    const pack = await ctx.createPackage(10, 500);
    const orderNo = `ZZ${ctx.suffix}GUARD`;
    await db.insert(orders).values({
      orderNo,
      userId: user.id,
      packageId: pack.id,
      packageName: pack.name,
      points: 10,
      amountCents: 500,
      channel: "alipay",
      status: "pending",
      meta: { paid_via: "alipay" },
    });

    const wrongAmount = await handleAlipayNotify(
      signedNotify({ out_trade_no: orderNo, total_amount: "0.01" }),
    );
    expect(wrongAmount.ok).toBe(false);

    const wrongApp = signedNotify({ out_trade_no: orderNo, total_amount: "5.00" });
    const params = Object.fromEntries(wrongApp);
    params.app_id = "2021999999999999";
    const resigned = new URLSearchParams(params);
    resigned.set("sign", signWithRsa2(buildSignContent(params, ["sign", "sign_type"]), privateKey));
    const appMismatch = await handleAlipayNotify(resigned);
    expect(appMismatch.ok).toBe(false);

    const [orderRow] = await db.select().from(orders).where(eq(orders.orderNo, orderNo));
    expect(orderRow.status).toBe("pending");
    const [userRow] = await db.select({ points: users.points }).from(users).where(eq(users.id, user.id));
    expect(userRow.points).toBe(0);
  });
});
