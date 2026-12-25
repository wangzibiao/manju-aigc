import { eq } from "drizzle-orm";

import { db } from "@/server/db";
import { paymentConfigs } from "@/server/db/schema";
import {
  ALIPAY_PROD_GATEWAY,
  ALIPAY_SANDBOX_GATEWAY,
  normalizePrivateKey,
  normalizePublicKey,
  type AlipayRuntimeConfig,
} from "@/server/alipay";
import { decryptSecret, encryptSecret, isSecretKeyConfigured } from "@/server/secret-crypto";

export const PAYMENT_CHANNELS = ["alipay", "wechat"] as const;
export type PaymentChannel = (typeof PAYMENT_CHANNELS)[number];
export type PaymentProduct = "qr" | "page";
const PAYMENT_PRODUCTS: PaymentProduct[] = ["qr", "page"];

export type PaymentConfigView = {
  channel: PaymentChannel;
  enabled: boolean;
  app_id: string;
  has_private_key: boolean;
  public_key: string;
  gateway: string;
  notify_url: string;
  return_url: string;
  products: PaymentProduct[];
  updated_by: string;
  update_time: string;
};

function asProducts(value: unknown): PaymentProduct[] {
  if (!Array.isArray(value)) return [];
  const result = PAYMENT_PRODUCTS.filter((item) => value.includes(item));
  return result;
}

function validateUrl(value: string, label: string): string {
  const text = value.trim();
  if (!text) return "";
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    throw Object.assign(new Error(`${label}格式不正确`), { status: 400 });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw Object.assign(new Error(`${label}仅支持 http/https`), { status: 400 });
  }
  return text;
}

async function findRow(channel: PaymentChannel) {
  const rows = await db.select().from(paymentConfigs).where(eq(paymentConfigs.channel, channel)).limit(1);
  return rows[0] ?? null;
}

/** 后台读取：私钥只回传是否已配置，绝不返回密文或明文。 */
export async function paymentConfigView(): Promise<{
  channels: PaymentConfigView[];
  secret_key_configured: boolean;
  gateways: { production: string; sandbox: string };
}> {
  const rows = await db.select().from(paymentConfigs);
  const map = new Map(rows.map((row) => [row.channel, row]));
  const channels = PAYMENT_CHANNELS.filter((channel) => channel === "alipay").map((channel) => {
    const row = map.get(channel);
    return {
      channel,
      enabled: row?.enabled ?? false,
      app_id: row?.appId ?? "",
      has_private_key: Boolean(row?.privateKeyCipher),
      public_key: row?.publicKey ?? "",
      gateway: row?.gateway || ALIPAY_PROD_GATEWAY,
      notify_url: row?.notifyUrl ?? "",
      return_url: row?.returnUrl ?? "",
      products: asProducts(row?.products),
      updated_by: row?.updatedBy ?? "",
      update_time: row?.updateTime?.toISOString() ?? "",
    } satisfies PaymentConfigView;
  });
  return {
    channels,
    secret_key_configured: isSecretKeyConfigured(),
    gateways: { production: ALIPAY_PROD_GATEWAY, sandbox: ALIPAY_SANDBOX_GATEWAY },
  };
}

/** 保存配置：私钥留空表示沿用旧值；启用前校验必填项完整。 */
export async function savePaymentConfig(
  input: Record<string, unknown>,
  updatedBy: string,
): Promise<PaymentConfigView> {
  const channel = String(input.channel ?? "alipay") as PaymentChannel;
  if (channel !== "alipay") {
    throw Object.assign(new Error("暂仅支持支付宝渠道"), { status: 400 });
  }
  const appId = String(input.app_id ?? "").trim().slice(0, 64);
  const gateway = validateUrl(String(input.gateway ?? ""), "支付宝网关") || ALIPAY_PROD_GATEWAY;
  const notifyUrl = validateUrl(String(input.notify_url ?? ""), "异步通知地址");
  const returnUrl = validateUrl(String(input.return_url ?? ""), "同步跳转地址");
  const products = asProducts(input.products);
  if (!products.length) {
    throw Object.assign(new Error("至少选择一种支付产品"), { status: 400 });
  }
  const enabled = input.enabled === true;

  const current = await findRow(channel);
  const privateKeyInput = String(input.private_key ?? "").trim();
  let privateKeyCipher = current?.privateKeyCipher ?? "";
  if (privateKeyInput) {
    if (!isSecretKeyConfigured()) {
      throw Object.assign(new Error("服务端未配置 PAYMENT_CONFIG_SECRET，无法加密保存私钥"), {
        status: 500,
      });
    }
    privateKeyCipher = encryptSecret(normalizePrivateKey(privateKeyInput));
  }

  const publicKeyInput = String(input.public_key ?? "").trim();
  const publicKey = publicKeyInput ? normalizePublicKey(publicKeyInput) : (current?.publicKey ?? "");

  if (enabled) {
    if (!appId) throw Object.assign(new Error("请填写支付宝 AppID"), { status: 400 });
    if (!privateKeyCipher) throw Object.assign(new Error("请填写应用私钥"), { status: 400 });
    if (!publicKey) throw Object.assign(new Error("请填写支付宝公钥"), { status: 400 });
    if (!notifyUrl) {
      throw Object.assign(new Error("启用支付前请填写异步通知地址，否则无法可靠对账"), { status: 400 });
    }
  }

  const [row] = await db
    .insert(paymentConfigs)
    .values({
      channel,
      enabled,
      appId,
      privateKeyCipher,
      publicKey,
      gateway,
      notifyUrl,
      returnUrl,
      products,
      updatedBy,
      updateTime: new Date(),
    })
    .onConflictDoUpdate({
      target: paymentConfigs.channel,
      set: {
        enabled,
        appId,
        privateKeyCipher,
        publicKey,
        gateway,
        notifyUrl,
        returnUrl,
        products,
        updatedBy,
        updateTime: new Date(),
      },
    })
    .returning();

  return {
    channel,
    enabled: row.enabled,
    app_id: row.appId,
    has_private_key: Boolean(row.privateKeyCipher),
    public_key: row.publicKey,
    gateway: row.gateway,
    notify_url: row.notifyUrl,
    return_url: row.returnUrl,
    products: asProducts(row.products),
    updated_by: row.updatedBy,
    update_time: row.updateTime.toISOString(),
  };
}

/** 运行时配置：未启用或资料不完整时返回 null，调用方回退到模拟支付。 */
export async function getAlipayRuntime(): Promise<AlipayRuntimeConfig | null> {
  const row = await findRow("alipay");
  if (!row?.enabled || !row.appId || !row.privateKeyCipher || !row.publicKey) return null;

  const privateKey = decryptSecret(row.privateKeyCipher);
  const products = asProducts(row.products);
  return {
    appId: row.appId,
    privateKey,
    publicKey: row.publicKey,
    gateway: row.gateway || ALIPAY_PROD_GATEWAY,
    notifyUrl: row.notifyUrl,
    returnUrl: row.returnUrl,
    products: products.length ? products : ["qr"],
  };
}
