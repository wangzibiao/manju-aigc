import { getAdminToken } from "./admin";

export type EditorialKind = "comic" | "video" | "image";
export type EditorialMediaType = "video" | "image";
export type EditorialStatus = "draft" | "pending" | "approved" | "offline";
export type EditorialAction = "submit" | "approve" | "reject" | "offline" | "publish" | "remove";

export type AdminEditorialItem = {
  id: number;
  kind: EditorialKind;
  title: string;
  category: string;
  mediaType: EditorialMediaType;
  coverUrl: string;
  author: string;
  description: string;
  prompt: string;
  tags: string[];
  sort: number;
  comicProjectId: number;
  status: EditorialStatus;
  reason: string;
  createTime: string;
  updateTime: string;
};

export type AdminEditorialCounts = {
  all: number;
  draft: number;
  pending: number;
  approved: number;
  offline: number;
};

export type AdminEditorialList = {
  items: AdminEditorialItem[];
  total: number;
  page: number;
  pageSize: number;
  counts: AdminEditorialCounts;
};

export type AdminEditorialQuery = {
  status?: EditorialStatus | "all";
  kind?: EditorialKind | "all";
  keyword?: string;
  page?: number;
  limit?: number;
};

export type EditorialPayload = {
  kind: EditorialKind;
  title: string;
  category: string;
  coverUrl: string;
  author: string;
  description: string;
  prompt: string;
  tags: string[];
  sort: number;
  comicProjectId: number;
};

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getAdminToken();
  const headers: Record<string, string> = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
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

export function fetchAdminContent(query: AdminEditorialQuery = {}): Promise<AdminEditorialList> {
  const params = new URLSearchParams();
  if (query.status && query.status !== "all") params.set("status", query.status);
  if (query.kind && query.kind !== "all") params.set("kind", query.kind);
  if (query.keyword?.trim()) params.set("keyword", query.keyword.trim());
  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  const search = params.toString();
  return request<AdminEditorialList>(`/api/admin/content/library${search ? `?${search}` : ""}`);
}

export function createAdminContent(payload: EditorialPayload): Promise<{ id: number }> {
  return request<{ id: number }>("/api/admin/content/library", {
    method: "POST",
    body: JSON.stringify({ action: "create", ...payload }),
  });
}

export function updateAdminContent(
  id: number,
  payload: EditorialPayload,
): Promise<{ id: number }> {
  return request<{ id: number }>("/api/admin/content/library", {
    method: "POST",
    body: JSON.stringify({ action: "update", id, ...payload }),
  });
}

export function applyAdminContentAction(input: {
  action: EditorialAction;
  ids: number[];
  reason?: string;
}): Promise<{ affected: number }> {
  return request<{ affected: number }>("/api/admin/content/library", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
