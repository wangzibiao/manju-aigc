import { createPrivateKey, createPublicKey, sign as signPayload, verify as verifyPayload } from "node:crypto";

export type AlipayRuntimeConfig = {
  appId: string;
  privateKey: string;
  publicKey: string;
  gateway: string;
  notifyUrl: string;
  returnUrl: string;
  products: string[];
};

export type AlipayResponse = Record<string, unknown> & {
  code?: string;
  msg?: string;
  sub_code?: string;
  sub_msg?: string;
};

export const ALIPAY_PROD_GATEWAY = "https://openapi.alipay.com/gateway.do";
export const ALIPAY_SANDBOX_GATEWAY = "https://openapi-sandbox.dl.alipaydev.com/gateway.do";

const GATEWAY_TIMEOUT_MS = 15_000;

function wrapPem(base64: string, label: string): string {
  const body = base64.replace(/\s+/g, "");
  const lines = body.match(/.{1,64}/g)?.join("\n") ?? body;
  return `-----BEGIN ${label}-----\n${lines}\n-----END ${label}-----`;
}

/** 兼容支付宝工具导出的纯 base64 与应用私钥/公钥 PEM。 */
export function normalizePrivateKey(value: string): string {
  const text = value.trim().replace(/\\n/g, "\n");
  const candidates = text.includes("BEGIN")
    ? [text]
    : [wrapPem(text, "PRIVATE KEY"), wrapPem(text, "RSA PRIVATE KEY")];
  for (const candidate of candidates) {
    try {
      const key = createPrivateKey(candidate);
      if (key.asymmetricKeyType === "rsa") return candidate;
    } catch {
      // 尝试下一种封装
    }
  }
  throw new Error("应用私钥格式不正确，请粘贴 PKCS#8/PKCS#1 PEM 或纯 base64");
}

export function normalizePublicKey(value: string): string {
  const text = value.trim().replace(/\\n/g, "\n");
  const candidates = text.includes("BEGIN") ? [text] : [wrapPem(text, "PUBLIC KEY")];
  for (const candidate of candidates) {
    try {
      const key = createPublicKey(candidate);
      if (key.asymmetricKeyType === "rsa") return candidate;
    } catch {
      // 尝试下一种封装
    }
  }
  throw new Error("支付宝公钥格式不正确，请粘贴公钥 PEM 或纯 base64");
}

/** 支付宝要求 GMT+8 的 `yyyy-MM-dd HH:mm:ss`。 */
export function beijingTimestamp(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")} ${pick("hour")}:${pick("minute")}:${pick("second")}`;
}

/** 按 key 升序拼接 `k=v&...`，空值也参与签名。 */
export function buildSignContent(params: Record<string, string>, skip: string[] = ["sign"]): string {
  const skipped = new Set(skip);
  return Object.keys(params)
    .filter((key) => !skipped.has(key) && params[key] !== undefined)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
}

export function signWithRsa2(content: string, privateKey: string): string {
  return signPayload("RSA-SHA256", Buffer.from(content, "utf8"), createPrivateKey(privateKey)).toString("base64");
}

export function verifyWithRsa2(content: string, signature: string, publicKey: string): boolean {
  try {
    return verifyPayload(
      "RSA-SHA256",
      Buffer.from(content, "utf8"),
      createPublicKey(publicKey),
      Buffer.from(signature, "base64"),
    );
  } catch {
    return false;
  }
}

export function buildAlipayRequest(
  config: AlipayRuntimeConfig,
  method: string,
  bizContent: Record<string, unknown>,
  options: { notifyUrl?: string; returnUrl?: string } = {},
): Record<string, string> {
  const params: Record<string, string> = {
    app_id: config.appId,
    method,
    format: "JSON",
    charset: "utf-8",
    sign_type: "RSA2",
    timestamp: beijingTimestamp(),
    version: "1.0",
    biz_content: JSON.stringify(bizContent),
  };
  const notifyUrl = options.notifyUrl ?? config.notifyUrl;
  const returnUrl = options.returnUrl ?? config.returnUrl;
  if (notifyUrl) params.notify_url = notifyUrl;
  if (returnUrl) params.return_url = returnUrl;
  params.sign = signWithRsa2(buildSignContent(params), config.privateKey);
  return params;
}

/** 从原始响应中截取指定 key 对应的 JSON 片段，用于按原样验签。 */
function extractRawNode(raw: string, key: string): string | null {
  const token = `"${key}"`;
  const keyIndex = raw.indexOf(token);
  if (keyIndex < 0) return null;
  let index = raw.indexOf(":", keyIndex + token.length);
  if (index < 0) return null;
  index += 1;
  while (index < raw.length && /\s/.test(raw[index])) index += 1;
  const start = index;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (; index < raw.length; index += 1) {
    const char = raw[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === "{" || char === "[") depth += 1;
    else if (char === "}" || char === "]") {
      depth -= 1;
      if (depth === 0) return raw.slice(start, index + 1);
    }
  }
  return null;
}

export function parseAlipayResponse(raw: string, method: string): AlipayResponse {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new Error("支付宝返回内容不是合法 JSON");
  }
  const nodeKey = `${method.replace(/\./g, "_")}_response`;
  const node = parsed[nodeKey];
  if (!node || typeof node !== "object") {
    throw new Error("支付宝返回缺少业务响应节点");
  }
  const response = node as AlipayResponse;
  if (response.code !== "10000") {
    throw new Error(response.sub_msg || response.msg || "支付宝接口调用失败");
  }
  return response;
}

export async function callAlipay(
  config: AlipayRuntimeConfig,
  method: string,
  bizContent: Record<string, unknown>,
): Promise<AlipayResponse> {
  const params = buildAlipayRequest(config, method, bizContent);
  let response: Response;
  try {
    response = await fetch(config.gateway, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
        Accept: "application/json",
      },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "网络异常";
    throw new Error(`支付宝网关请求失败：${reason}`);
  }
  if (!response.ok) {
    throw new Error(`支付宝网关返回 HTTP ${response.status}`);
  }

  const raw = await response.text();
  const node = extractRawNode(raw, `${method.replace(/\./g, "_")}_response`);
  const sign = (() => {
    try {
      return String((JSON.parse(raw) as Record<string, unknown>).sign ?? "");
    } catch {
      return "";
    }
  })();
  if (node && sign && config.publicKey && !verifyWithRsa2(node, sign, config.publicKey)) {
    throw new Error("支付宝响应验签失败");
  }
  return parseAlipayResponse(raw, method);
}

export async function alipayPrecreate(
  config: AlipayRuntimeConfig,
  input: { outTradeNo: string; totalAmount: string; subject: string },
): Promise<{ qrCode: string }> {
  const response = await callAlipay(config, "alipay.trade.precreate", {
    out_trade_no: input.outTradeNo,
    total_amount: input.totalAmount,
    subject: input.subject,
    timeout_express: "30m",
  });
  const qrCode = String(response.qr_code ?? "");
  if (!qrCode) throw new Error("支付宝未返回支付二维码");
  return { qrCode };
}

export function alipayPagePayUrl(
  config: AlipayRuntimeConfig,
  input: { outTradeNo: string; totalAmount: string; subject: string },
): string {
  const params = buildAlipayRequest(
    config,
    "alipay.trade.page.pay",
    {
      product_code: "FAST_INSTANT_TRADE_PAY",
      out_trade_no: input.outTradeNo,
      total_amount: input.totalAmount,
      subject: input.subject,
      timeout_express: "30m",
    },
    { returnUrl: config.returnUrl || undefined, notifyUrl: config.notifyUrl || undefined },
  );
  const url = new URL(config.gateway);
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
  return url.toString();
}

export async function alipayQueryTrade(config: AlipayRuntimeConfig, outTradeNo: string): Promise<AlipayResponse> {
  return callAlipay(config, "alipay.trade.query", { out_trade_no: outTradeNo });
}

export type AlipayNotify = Record<string, string>;

/** 异步通知验签：剔除 sign/sign_type 后按 key 升序验签。 */
export function verifyAlipayNotify(publicKey: string, form: URLSearchParams): AlipayNotify {
  const params: AlipayNotify = {};
  form.forEach((value, key) => {
    params[key] = value;
  });
  const signature = params.sign ?? "";
  delete params.sign;
  delete params.sign_type;
  if (!signature) throw new Error("支付宝通知缺少签名");
  if (!verifyWithRsa2(buildSignContent(params, []), signature, publicKey)) {
    throw new Error("支付宝通知验签失败");
  }
  return params;
}

export function yuanToCents(value: unknown): number {
  const text = String(value ?? "").trim();
  if (!text) return -1;
  const amount = Number(text);
  if (!Number.isFinite(amount) || amount < 0) return -1;
  return Math.round(amount * 100);
}
