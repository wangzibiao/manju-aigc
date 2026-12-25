import { getAdminToken } from "./admin";

export type AdminWorkflowItem = {
  id: number;
  title: string;
  description: string;
  ownerId: number;
  ownerName: string;
  ownerUsername: string;
  nodeCount: number;
  isPublic: boolean;
  isOfficial: boolean;
  createTime: string;
  updateTime: string;
};

export type AdminWorkflowList = {
  items: AdminWorkflowItem[];
  total: number;
  page: number;
  pageSize: number;
};

export type AdminWorkflowFilter = "all" | "public" | "official";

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

export function fetchAdminWorkflows(query: {
  keyword?: string;
  filter?: AdminWorkflowFilter;
  page?: number;
  limit?: number;
} = {}): Promise<AdminWorkflowList> {
  const params = new URLSearchParams();
  if (query.keyword?.trim()) params.set("keyword", query.keyword.trim());
  if (query.filter && query.filter !== "all") params.set("filter", query.filter);
  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  const search = params.toString();
  return request<AdminWorkflowList>(`/api/admin/workflows${search ? `?${search}` : ""}`);
}

export function updateAdminWorkflowFlags(input: {
  ids: number[];
  is_public?: boolean;
  is_official?: boolean;
}): Promise<{ affected: number }> {
  return request<{ affected: number }>("/api/admin/workflows", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
