"use client";

import { getToken } from "@/lib/api/client";

const SESSION_KEY = "mj_analytics_session";

let cachedSessionId = "";

function sessionId(): string {
  if (typeof window === "undefined") return "";
  if (cachedSessionId) return cachedSessionId;
  try {
    const existing = window.sessionStorage.getItem(SESSION_KEY);
    if (existing) {
      cachedSessionId = existing;
      return existing;
    }
    const value =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage.setItem(SESSION_KEY, value);
    cachedSessionId = value;
    return value;
  } catch {
    return "";
  }
}

/**
 * 前端关键行为埋点。失败静默，不影响主流程。
 * eventKey 由会话 + 事件名 + 时间戳组成，用于服务端去重。
 */
export function trackEvent(
  eventName: string,
  props: Record<string, unknown> = {},
  options: { page?: string; projectId?: number } = {},
): void {
  if (typeof window === "undefined") return;
  const sid = sessionId();
  const token = getToken();
  const body = JSON.stringify({
    eventName,
    eventKey: `${sid || "anon"}:${eventName}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
    sessionId: sid,
    page: options.page ?? window.location.pathname,
    projectId: options.projectId,
    props,
  });

  void fetch("/api/events", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { "X-User-Token": token } : {}),
    },
    body,
    keepalive: true,
  }).catch(() => undefined);
}
