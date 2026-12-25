import type { ApiEnvelope } from "./types";

export const TOKEN_KEY = "front_user_token";

export class ApiError extends Error {
  code: number;
  status: number;

  constructor(message: string, code = 400, status = 200) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

export function getToken(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(TOKEN_KEY) || "";
}

export function setToken(token: string | null): void {
  if (typeof window === "undefined") return;
  if (token) {
    window.localStorage.setItem(TOKEN_KEY, token);
  } else {
    window.localStorage.removeItem(TOKEN_KEY);
  }
}

export type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  formData?: FormData;
  signal?: AbortSignal;
};

async function performRequest<T>(url: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const token = getToken();
  if (token) {
    headers["X-User-Token"] = token;
  }

  let payload: BodyInit | undefined;
  if (options.formData) {
    payload = options.formData;
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(options.body);
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? "GET",
      headers,
      body: payload,
      signal: options.signal,
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError("网络请求失败，请检查网络或接口地址", 0, 0);
  }

  let json: unknown = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }

  const envelope = json as ApiEnvelope<T> | null;
  if (!envelope || typeof envelope.code !== "number") {
    throw new ApiError(`接口返回异常（HTTP ${response.status}）`, response.status, response.status);
  }
  if (envelope.code !== 0) {
    throw new ApiError(
      envelope.message || "请求失败",
      envelope.code,
      response.status,
    );
  }

  return envelope.data;
}

/** 直连本站接口 */
export function localRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return performRequest<T>(path, options);
}

/**
 * 带会话头下载二进制文件并触发浏览器保存。
 * 导出接口依赖 X-User-Token，普通 <a href> 无法携带，只能用 fetch + blob。
 */
export async function downloadFile(path: string): Promise<{ fileName: string }> {
  if (typeof window === "undefined") throw new ApiError("仅支持在浏览器中下载", 0, 0);
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers["X-User-Token"] = token;

  let response: Response;
  try {
    response = await fetch(path, { headers, cache: "no-store" });
  } catch {
    throw new ApiError("网络请求失败，请检查网络或接口地址", 0, 0);
  }
  if (!response.ok) {
    let message = `下载失败（HTTP ${response.status}）`;
    try {
      const json = (await response.json()) as { message?: unknown } | null;
      if (json && typeof json.message === "string") message = json.message;
    } catch {
      // 非 JSON 错误体时保留默认提示
    }
    throw new ApiError(message, response.status, response.status);
  }

  const disposition = response.headers.get("Content-Disposition") ?? "";
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  const plain = /filename="?([^";]+)"?/i.exec(disposition);
  let fileName = "download.zip";
  if (utf8?.[1]) {
    try {
      fileName = decodeURIComponent(utf8[1]);
    } catch {
      fileName = utf8[1];
    }
  } else if (plain?.[1]) {
    fileName = plain[1];
  }

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { fileName };
}

export function assetUrl(url: string | null | undefined): string {
  return (url || "").trim();
}

export function formatPoints(value: number): string {
  return new Intl.NumberFormat("zh-CN").format(value);
}

export function formatPrice(cents: number): string {
  return `¥${(cents / 100).toFixed(2)}`;
}

export function formatTime(seconds: number): string {
  if (!seconds) return "-";
  const date = new Date(seconds * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatLocaleTime(seconds: number | null | undefined): string {
  if (!seconds) return "-";
  return new Date(seconds * 1000).toLocaleString();
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "操作失败，请稍后重试";
}

export function pollDelay(attempt: number): number {
  return Math.min(5000, 1500 + attempt * 500);
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      window.clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
