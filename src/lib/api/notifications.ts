import { getToken } from "./client";

export type NotificationItem = {
  id: number;
  type: string;
  title: string;
  content: string;
  link: string;
  read: boolean;
  createTime: string;
};

export type NotificationList = {
  items: NotificationItem[];
  total: number;
  page: number;
  pageSize: number;
  unread: number;
};

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = { Accept: "application/json" };
  if (token) headers["X-User-Token"] = token;
  if (init.body) headers["Content-Type"] = "application/json";

  const response = await fetch(path, { ...init, headers, cache: "no-store" });
  const json = (await response.json().catch(() => null)) as
    | { code: number; message: string; data: T }
    | null;

  if (!response.ok || !json || json.code !== 0) {
    throw new Error(json?.message || "请求失败，请稍后重试");
  }
  return json.data;
}

export function listNotifications(
  options: { page?: number; pageSize?: number; unreadOnly?: boolean } = {},
): Promise<NotificationList> {
  const query = new URLSearchParams({
    page: String(options.page ?? 1),
    limit: String(options.pageSize ?? 20),
  });
  if (options.unreadOnly) query.set("filter", "unread");
  return request<NotificationList>(`/api/notifications?${query.toString()}`);
}

export function markNotificationsRead(ids?: number[]): Promise<{ affected: number }> {
  return request<{ affected: number }>("/api/notifications", {
    method: "POST",
    body: JSON.stringify(ids && ids.length ? { action: "read", ids } : { action: "read_all" }),
  });
}

export function createTaskNotification(input: {
  title: string;
  content?: string;
  link?: string;
}): Promise<{ created: number }> {
  return request<{ created: number }>("/api/notifications", {
    method: "POST",
    body: JSON.stringify({ action: "create", type: "task", ...input }),
  });
}
