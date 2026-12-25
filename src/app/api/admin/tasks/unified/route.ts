import { remoteAdminRequest } from "@/server/remote-admin";
import { requirePermission } from "@/server/rbac";
import type { Paged } from "@/lib/api/types";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const DAY_MS = 86_400_000;

const SUCCESS_STATES = new Set(["success", "succeeded", "completed", "done"]);
const FAILED_STATES = new Set(["failed", "error", "cancelled", "canceled"]);

type RemoteRow = Record<string, unknown>;
type StatusBucket = "running" | "success" | "failed";

function toNumber(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function statusBucket(value: unknown): StatusBucket {
  const state = String(value ?? "").toLowerCase();
  if (SUCCESS_STATES.has(state)) return "success";
  if (FAILED_STATES.has(state)) return "failed";
  return "running";
}

/** 关键词覆盖任务 ID、来源、结果、错误、平台/供应商与用户信息。 */
function searchableText(row: RemoteRow): string {
  const user = (row.user ?? {}) as RemoteRow;
  return [
    row.id,
    row.task_id,
    row.source_url,
    row.source_file,
    row.prompt,
    row.error_message,
    row.message,
    row.platform,
    row.operation,
    row.media_type,
    row.provider,
    row.api_vendor,
    row.api_config_name,
    row.user_id,
    row.username,
    user.nickname,
    user.username,
  ]
    .filter((item) => typeof item === "string" || typeof item === "number")
    .join(" ")
    .toLowerCase();
}

/**
 * 源站任务列表不支持服务端筛选，这里按最近 N 页采样后本地过滤。
 * 采样上限 1000 条/类，超出部分在响应中通过 truncated 标记。
 */
async function sampleRows(
  request: Request,
  kind: "parse" | "generation",
  type: string,
  days: number,
): Promise<{ rows: RemoteRow[]; scanned: number; truncated: boolean }> {
  const path = kind === "parse" ? "/admin/tasks" : "/generation/records";
  const rows: RemoteRow[] = [];
  let total = 0;
  let scanned = 0;
  let orderedDesc: boolean | null = null;
  const sinceSec = days > 0 ? Math.floor((Date.now() - days * DAY_MS) / 1000) : 0;

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
    if (type) params.set("type", type);
    const data = await remoteAdminRequest<Paged<RemoteRow>>(request, `${path}?${params.toString()}`);
    const list = Array.isArray(data.list) ? data.list : [];
    if (page === 1) total = toNumber(data.total);

    scanned += list.length;
    rows.push(...list);

    if (list.length >= 2) {
      const first = toNumber(list[0]?.create_time);
      const last = toNumber(list[list.length - 1]?.create_time);
      if (first > 0 && last > 0) orderedDesc = first >= last;
    }

    const totalPages = toNumber(data.total_pages);
    if (list.length < PAGE_SIZE || (totalPages > 0 && page >= totalPages)) break;
    if (sinceSec > 0 && orderedDesc) {
      const lastTime = toNumber(list[list.length - 1]?.create_time);
      if (lastTime > 0 && lastTime < sinceSec) break;
    }
  }

  const truncated = total > rows.length || (total === 0 && rows.length === MAX_PAGES * PAGE_SIZE);
  return { rows, scanned, truncated };
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "tasks:view");
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  const kind = url.searchParams.get("kind") === "generation" ? "generation" : "parse";
  const type = (url.searchParams.get("type") ?? "").trim();

  const rawStatus = (url.searchParams.get("status") ?? "").trim();
  const status: "all" | StatusBucket = ["running", "success", "failed"].includes(rawStatus)
    ? (rawStatus as StatusBucket)
    : "all";

  const keyword = (url.searchParams.get("keyword") ?? "").trim().toLowerCase();
  const rawDays = Math.round(Number(url.searchParams.get("days") ?? 0) || 0);
  const days = [7, 30].includes(rawDays) ? rawDays : 0;
  const page = Math.max(1, Math.round(Number(url.searchParams.get("page") ?? 1) || 1));
  const limit = Math.min(50, Math.max(1, Math.round(Number(url.searchParams.get("limit") ?? 10) || 10)));
  const sinceSec = days > 0 ? Math.floor((Date.now() - days * DAY_MS) / 1000) : 0;

  try {
    const sampled = await sampleRows(request, kind, type, days);
    const filtered = sampled.rows.filter((row) => {
      if (status !== "all" && statusBucket(row.status ?? row.state) !== status) return false;
      if (sinceSec > 0 && toNumber(row.create_time) < sinceSec) return false;
      if (keyword && !searchableText(row).includes(keyword)) return false;
      return true;
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const list = filtered.slice((page - 1) * limit, page * limit);

    return Response.json({
      code: 0,
      message: "ok",
      data: {
        list,
        total,
        page,
        limit,
        total_pages: totalPages,
        scanned: sampled.scanned,
        sampled: sampled.rows.length,
        truncated: sampled.truncated,
      },
    });
  } catch (cause) {
    return Response.json(
      { code: 502, message: cause instanceof Error ? cause.message : "任务筛选失败" },
      { status: 502 },
    );
  }
}
