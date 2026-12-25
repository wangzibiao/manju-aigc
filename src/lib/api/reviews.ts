import { getAdminToken } from "./admin";

export type AdminReviewType = "generation" | "submission" | "share";
export type AdminReviewStatus = "pending" | "approved" | "rejected";
export type AdminReviewAction = "approve" | "reject" | "assign";

export type AdminReviewItem = {
  id: string;
  type: AdminReviewType;
  targetId: number;
  title: string;
  summary: string;
  coverUrl: string;
  author: string;
  status: AdminReviewStatus;
  reason: string;
  reviewer: string;
  createTime: string;
  targetStatus: string;
  link: string;
};

export type AdminReviewCounts = {
  all: number;
  generation: number;
  submission: number;
  share: number;
  pending: number;
};

export type AdminReviewList = {
  items: AdminReviewItem[];
  total: number;
  page: number;
  pageSize: number;
  counts: AdminReviewCounts;
};

export type AdminReviewQuery = {
  type?: AdminReviewType | "all";
  status?: AdminReviewStatus | "all";
  keyword?: string;
  page?: number;
  limit?: number;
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

export function fetchAdminReviews(query: AdminReviewQuery = {}): Promise<AdminReviewList> {
  const params = new URLSearchParams();
  if (query.type && query.type !== "all") params.set("type", query.type);
  if (query.status && query.status !== "all") params.set("status", query.status);
  if (query.keyword?.trim()) params.set("keyword", query.keyword.trim());
  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  const search = params.toString();
  return request<AdminReviewList>(`/api/admin/reviews${search ? `?${search}` : ""}`);
}

export function reviewAdminContent(input: {
  action: AdminReviewAction;
  type: AdminReviewType;
  ids: number[];
  reason?: string;
}): Promise<{ affected: number; status: AdminReviewStatus }> {
  return request<{ affected: number; status: AdminReviewStatus }>("/api/admin/reviews", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
