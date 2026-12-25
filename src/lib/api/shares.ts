import { getToken } from "./client";

export type ShareAsset = {
  url: string;
  type?: string;
};

export type CreateShareInput = {
  generationId: number;
  title: string;
  description?: string;
  prompt?: string;
  type: "video" | "image";
  coverUrl?: string;
  assets: ShareAsset[];
};

export type WorkShareResult = {
  token: string;
  url: string;
  status: string;
};

export type SubmissionResult = {
  id: number;
  status: string;
};

export type PublicShare = {
  status: string;
  token?: string;
  title?: string;
  coverUrl?: string;
  viewCount?: number;
  createTime?: string;
  author?: string;
  type?: "video" | "image";
  prompt?: string;
  description?: string;
  assets?: ShareAsset[];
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

export function createWorkShare(input: CreateShareInput): Promise<WorkShareResult> {
  return request<WorkShareResult>("/api/shares", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function createSubmission(input: CreateShareInput & { category?: string }): Promise<SubmissionResult> {
  return request<SubmissionResult>("/api/submissions", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getPublicShare(token: string): Promise<PublicShare> {
  return request<PublicShare>(`/api/shares/${encodeURIComponent(token)}`);
}
