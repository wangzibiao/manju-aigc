import { getToken } from "./client";

export type ProjectStatus = "draft" | "generating" | "done" | "failed";

export type ProjectRecord = {
  id: number;
  externalUserId: string;
  type: string;
  title: string | null;
  coverUrl: string | null;
  status: string;
  currentStep: number;
  meta: Record<string, unknown>;
  agentId: string | null;
  createTime: string;
  updateTime: string;
  deletedAt: string | null;
};

export type ProjectListResult = {
  items: ProjectRecord[];
  total: number;
  limit: number;
  offset: number;
};

export type ProjectListQuery = {
  type?: string;
  status?: string;
  limit?: number;
  offset?: number;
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

export function listProjects(query: ProjectListQuery = {}): Promise<ProjectListResult> {
  const params = new URLSearchParams();
  if (query.type) params.set("type", query.type);
  if (query.status) params.set("status", query.status);
  if (typeof query.limit === "number") params.set("limit", String(query.limit));
  if (typeof query.offset === "number") params.set("offset", String(query.offset));
  const suffix = params.toString();
  return request<ProjectListResult>(`/api/projects${suffix ? `?${suffix}` : ""}`);
}

export function createProject(input: {
  type?: string;
  title?: string;
  coverUrl?: string;
  meta?: Record<string, unknown>;
}): Promise<ProjectRecord> {
  return request<ProjectRecord>("/api/projects", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateProject(
  id: number,
  patch: {
    title?: string;
    coverUrl?: string;
    status?: string;
    currentStep?: number;
    meta?: Record<string, unknown>;
  },
): Promise<ProjectRecord> {
  return request<ProjectRecord>(`/api/projects/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteProject(id: number): Promise<{ id: number }> {
  return request<{ id: number }>(`/api/projects/${id}`, { method: "DELETE" });
}

export function duplicateProject(project: ProjectRecord): Promise<ProjectRecord> {
  return createProject({
    type: project.type,
    title: `${project.title || "未命名项目"} 副本`,
    coverUrl: project.coverUrl ?? undefined,
    meta: project.meta ?? {},
  });
}
