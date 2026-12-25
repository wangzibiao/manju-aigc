import { getAdminToken } from "./admin";
import { getToken } from "./client";

export type AssetStatus = "enabled" | "disabled";
export type AssetType = "image" | "video" | "audio" | "script";
export type AssetAction = "enable" | "disable" | "remove";

export type AdminAssetItem = {
  id: number;
  title: string;
  type: AssetType;
  category: string;
  url: string;
  tags: string[];
  sort: number;
  status: AssetStatus;
  referenceCount: number;
  createTime: string;
};

export type AdminAssetCounts = {
  all: number;
  enabled: number;
  disabled: number;
};

export type AdminAssetList = {
  items: AdminAssetItem[];
  total: number;
  page: number;
  pageSize: number;
  counts: AdminAssetCounts;
};

export type AssetPayload = {
  title: string;
  type: AssetType;
  category: string;
  url: string;
  tags: string[];
  sort: number;
};

export type PublicAsset = {
  id: number;
  title: string;
  type: AssetType;
  category: string;
  url: string;
  tags: string[];
  sort: number;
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

export function fetchAdminAssets(query: {
  status?: AssetStatus | "all";
  type?: AssetType | "all";
  keyword?: string;
  page?: number;
  limit?: number;
} = {}): Promise<AdminAssetList> {
  const params = new URLSearchParams();
  if (query.status && query.status !== "all") params.set("status", query.status);
  if (query.type && query.type !== "all") params.set("type", query.type);
  if (query.keyword?.trim()) params.set("keyword", query.keyword.trim());
  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  const search = params.toString();
  return request<AdminAssetList>(`/api/admin/content/assets${search ? `?${search}` : ""}`);
}

export function createAdminAsset(payload: AssetPayload): Promise<{ id: number }> {
  return request<{ id: number }>("/api/admin/content/assets", {
    method: "POST",
    body: JSON.stringify({ action: "create", ...payload }),
  });
}

export function updateAdminAsset(id: number, payload: AssetPayload): Promise<{ id: number }> {
  return request<{ id: number }>("/api/admin/content/assets", {
    method: "POST",
    body: JSON.stringify({ action: "update", id, ...payload }),
  });
}

export function applyAdminAssetAction(input: {
  action: AssetAction;
  ids: number[];
}): Promise<{ affected: number }> {
  return request<{ affected: number }>("/api/admin/content/assets", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function fetchPublicAssets(type: AssetType = "image", limit = 24): Promise<PublicAsset[]> {
  const params = new URLSearchParams({ type, limit: String(limit) });
  const response = await fetch(`/api/content/assets?${params.toString()}`, { cache: "no-store" });
  if (!response.ok) return [];
  const json = (await response.json().catch(() => null)) as
    | { code: number; data: PublicAsset[] }
    | null;
  if (!json || json.code !== 0 || !Array.isArray(json.data)) return [];
  return json.data;
}

export async function recordPublicAssetUse(id: number, projectId: number): Promise<void> {
  const token = getToken();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers["X-User-Token"] = token;
  await fetch("/api/content/assets", {
    method: "POST",
    headers,
    body: JSON.stringify({ id, projectId }),
  });
}
