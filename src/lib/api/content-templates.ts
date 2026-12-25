import { getAdminToken } from "./admin";

export type TemplateStatus = "draft" | "published" | "offline";
export type TemplateAction = "publish" | "offline" | "remove";

export type AdminTemplateItem = {
  id: number;
  title: string;
  subtitle: string;
  category: string;
  coverUrl: string;
  remoteProjectId: number;
  sort: number;
  status: TemplateStatus;
  reason: string;
  createTime: string;
  updateTime: string;
};

export type AdminTemplateCounts = {
  all: number;
  draft: number;
  published: number;
  offline: number;
};

export type AdminTemplateList = {
  items: AdminTemplateItem[];
  total: number;
  page: number;
  pageSize: number;
  counts: AdminTemplateCounts;
};

export type TemplatePayload = {
  title: string;
  subtitle: string;
  category: string;
  coverUrl: string;
  remoteProjectId: number;
  sort: number;
};

export type PublicTemplate = {
  id: number;
  title: string;
  subtitle: string;
  category: string;
  coverUrl: string;
  remoteProjectId: number;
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

export function fetchAdminTemplates(query: {
  status?: TemplateStatus | "all";
  keyword?: string;
  page?: number;
  limit?: number;
} = {}): Promise<AdminTemplateList> {
  const params = new URLSearchParams();
  if (query.status && query.status !== "all") params.set("status", query.status);
  if (query.keyword?.trim()) params.set("keyword", query.keyword.trim());
  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  const search = params.toString();
  return request<AdminTemplateList>(`/api/admin/content/templates${search ? `?${search}` : ""}`);
}

export function createAdminTemplate(payload: TemplatePayload): Promise<{ id: number }> {
  return request<{ id: number }>("/api/admin/content/templates", {
    method: "POST",
    body: JSON.stringify({ action: "create", ...payload }),
  });
}

export function updateAdminTemplate(
  id: number,
  payload: TemplatePayload,
): Promise<{ id: number }> {
  return request<{ id: number }>("/api/admin/content/templates", {
    method: "POST",
    body: JSON.stringify({ action: "update", id, ...payload }),
  });
}

export function applyAdminTemplateAction(input: {
  action: TemplateAction;
  ids: number[];
}): Promise<{ affected: number }> {
  return request<{ affected: number }>("/api/admin/content/templates", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function fetchPublishedTemplates(): Promise<PublicTemplate[]> {
  const response = await fetch("/api/content/templates", { cache: "no-store" });
  if (!response.ok) return [];
  const json = (await response.json().catch(() => null)) as
    | { code: number; data: PublicTemplate[] }
    | null;
  if (!json || json.code !== 0 || !Array.isArray(json.data)) return [];
  return json.data;
}
