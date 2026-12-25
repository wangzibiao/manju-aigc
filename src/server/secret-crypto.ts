import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * 服务商 API Key、支付渠道私钥等敏感配置的对称加密。
 * 使用现有 PAYMENT_CONFIG_SECRET（32 字节 base64），同时加密支付和上游服务商凭据。
 */
const VERSION = "v1";
const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;

function encryptionKey(): Buffer {
  const raw = (process.env.PAYMENT_CONFIG_SECRET ?? "").trim();
  if (!raw) {
    throw new Error("未配置 PAYMENT_CONFIG_SECRET（32 字节 base64），无法保存服务商或支付密钥");
  }
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new Error("PAYMENT_CONFIG_SECRET 必须是 32 字节的 base64 字符串");
  }
  return key;
}

export function isSecretKeyConfigured(): boolean {
  try {
    encryptionKey();
    return true;
  } catch {
    return false;
  }
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64"), tag.toString("base64"), encrypted.toString("base64")].join(":");
}

export function decryptSecret(value: string): string {
  const [version, ivPart, tagPart, dataPart] = value.split(":");
  if (version !== VERSION || !ivPart || !tagPart || !dataPart) {
    throw new Error("支付密钥密文格式错误");
  }
  const decipher = createDecipheriv(ALGORITHM, encryptionKey(), Buffer.from(ivPart, "base64"));
  decipher.setAuthTag(Buffer.from(tagPart, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(dataPart, "base64")), decipher.final()]).toString("utf8");
}
