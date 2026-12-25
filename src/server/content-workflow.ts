import { and, desc, eq, inArray, isNull } from "drizzle-orm";

import { auditLogs, db, projects } from "@/server/db";

export type EditorialKind = "comic" | "video" | "image";
export type EditorialMediaType = "video" | "image";
export type EditorialStatus = "draft" | "pending" | "approved" | "offline";
export type EditorialAction = "submit" | "approve" | "reject" | "offline" | "publish" | "remove";

export type EditorialInput = {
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
};

export type EditorialItem = EditorialInput & {
  id: number;
  status: EditorialStatus;
  reason: string;
  createTime: string;
  updateTime: string;
};

export type EditorialCounts = {
  all: number;
  draft: number;
  pending: number;
  approved: number;
  offline: number;
};

export type EditorialFilters = {
  status: EditorialStatus | "all";
  kind: EditorialKind | "all";
  keyword: string;
  page: number;
  pageSize: number;
};

export type EditorialListResult = {
  items: EditorialItem[];
  total: number;
  page: number;
  pageSize: number;
  counts: EditorialCounts;
};

export type EditorialRow = {
  id: number;
  title: string | null;
  coverUrl: string | null;
  status: string;
  meta: unknown;
  createTime: Date;
  updateTime: Date;
};

const KINDS = new Set<EditorialKind>(["comic", "video", "image"]);
const LEGACY_KINDS = new Set<string>(["case", "inspiration"]);
const STATUSES = new Set<EditorialStatus>(["draft", "pending", "approved", "offline"]);

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function clean(value: unknown, max: number): string {
  return readString(value).slice(0, max);
}

function readMeta(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function readTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => readString(item))
    .filter(Boolean)
    .slice(0, 8);
}

function normalizeStatus(value: string): EditorialStatus {
  return STATUSES.has(value as EditorialStatus) ? (value as EditorialStatus) : "draft";
}

function positiveInt(value: unknown): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
}

function resolveKind(meta: Record<string, unknown>): EditorialKind | null {
  if (KINDS.has(meta.kind as EditorialKind)) return meta.kind as EditorialKind;
  if (LEGACY_KINDS.has(String(meta.kind))) {
    return meta.mediaType === "image" ? "image" : "video";
  }
  return null;
}

export function toEditorialItem(row: EditorialRow): EditorialItem | null {
  const meta = readMeta(row.meta);
  const kind = resolveKind(meta);
  if (!kind) return null;
  return {
    id: row.id,
    kind,
    title: row.title?.trim() || "未命名内容",
    category: readString(meta.category) || "其他",
    mediaType: kind === "image" ? "image" : "video",
    coverUrl: row.coverUrl?.trim() || readString(meta.coverUrl),
    author: readString(meta.author) || "漫剧工坊",
    description: readString(meta.description),
    prompt: readString(meta.prompt),
    tags: readTags(meta.tags),
    sort: Number.isFinite(Number(meta.sort)) ? Math.trunc(Number(meta.sort)) : 0,
    comicProjectId: positiveInt(meta.comicProjectId),
    status: normalizeStatus(row.status),
    reason: readString(meta.reason),
    createTime: row.createTime.toISOString(),
    updateTime: row.updateTime.toISOString(),
  };
}

function normalizeKind(value: unknown, mediaType: unknown): EditorialKind {
  if (KINDS.has(value as EditorialKind)) return value as EditorialKind;
  if (LEGACY_KINDS.has(String(value))) {
    return mediaType === "image" ? "image" : "video";
  }
  return mediaType === "image" ? "image" : "video";
}

function normalizeInput(input: Partial<EditorialInput> & { mediaType?: string }): EditorialInput {
  const kind = normalizeKind(input.kind, input.mediaType);
  return {
    kind,
    title: clean(input.title, 120),
    category: clean(input.category, 32) || "其他",
    mediaType: kind === "image" ? "image" : "video",
    coverUrl: clean(input.coverUrl, 1024),
    author: clean(input.author, 64) || "漫剧工坊",
    description: clean(input.description, 1000),
    prompt: clean(input.prompt, 4000),
    tags: (Array.isArray(input.tags) ? input.tags : []).map((tag) => clean(tag, 24)).filter(Boolean).slice(0, 8),
    sort: Number.isFinite(Number(input.sort)) ? Math.trunc(Number(input.sort)) : 0,
    comicProjectId: kind === "comic" ? positiveInt(input.comicProjectId) : 0,
  };
}

function toMeta(input: EditorialInput): Record<string, unknown> {
  return {
    kind: input.kind,
    category: input.category,
    mediaType: input.mediaType,
    author: input.author,
    description: input.description,
    prompt: input.prompt,
    tags: input.tags,
    sort: input.sort,
    comicProjectId: input.comicProjectId,
  };
}

async function loadEditorialRows(): Promise<EditorialRow[]> {
  return db
    .select({
      id: projects.id,
      title: projects.title,
      coverUrl: projects.coverUrl,
      status: projects.status,
      meta: projects.meta,
      createTime: projects.createTime,
      updateTime: projects.updateTime,
    })
    .from(projects)
    .where(and(eq(projects.type, "editorial"), isNull(projects.deletedAt)))
    .orderBy(desc(projects.updateTime))
    .limit(1000);
}

export async function listEditorial(filters: EditorialFilters): Promise<EditorialListResult> {
  const rows = await loadEditorialRows();
  const all = rows
    .map((row) => toEditorialItem(row))
    .filter((item): item is EditorialItem => item !== null);

  const counts: EditorialCounts = {
    all: all.length,
    draft: all.filter((item) => item.status === "draft").length,
    pending: all.filter((item) => item.status === "pending").length,
    approved: all.filter((item) => item.status === "approved").length,
    offline: all.filter((item) => item.status === "offline").length,
  };

  const keyword = filters.keyword.trim().toLowerCase();
  const filtered = all.filter((item) => {
    if (filters.status !== "all" && item.status !== filters.status) return false;
    if (filters.kind !== "all" && item.kind !== filters.kind) return false;
    if (!keyword) return true;
    return [item.title, item.category, item.author, item.description, item.tags.join(" ")]
      .join(" ")
      .toLowerCase()
      .includes(keyword);
  });

  const start = (filters.page - 1) * filters.pageSize;
  return {
    items: filtered.slice(start, start + filters.pageSize),
    total: filtered.length,
    page: filters.page,
    pageSize: filters.pageSize,
    counts,
  };
}

export async function listPublishedContent(limit = 120): Promise<EditorialItem[]> {
  const rows = await db
    .select({
      id: projects.id,
      title: projects.title,
      coverUrl: projects.coverUrl,
      status: projects.status,
      meta: projects.meta,
      createTime: projects.createTime,
      updateTime: projects.updateTime,
    })
    .from(projects)
    .where(
      and(
        eq(projects.type, "editorial"),
        eq(projects.status, "approved"),
        isNull(projects.deletedAt),
      ),
    )
    .orderBy(desc(projects.updateTime))
    .limit(300);

  return rows
    .map((row) => toEditorialItem(row))
    .filter(
      (item): item is EditorialItem =>
        item !== null && Boolean(item.coverUrl) && (item.kind === "comic" || Boolean(item.prompt)),
    )
    .sort((a, b) => a.sort - b.sort || b.updateTime.localeCompare(a.updateTime))
    .slice(0, limit);
}

export async function listPublishedEditorial(
  kind: EditorialKind,
  limit = 60,
): Promise<EditorialItem[]> {
  const all = await listPublishedContent(300);
  return all.filter((item) => item.kind === kind).slice(0, limit);
}

export async function createEditorial(
  adminId: string,
  input: Partial<EditorialInput>,
): Promise<{ id: number }> {
  const normalized = normalizeInput(input);
  if (!normalized.title) throw new Error("请填写内容标题");
  if (normalized.kind !== "comic" && !normalized.prompt) throw new Error("请填写提示词");

  const [row] = await db
    .insert(projects)
    .values({
      externalUserId: `admin-${adminId}`,
      type: "editorial",
      title: normalized.title,
      coverUrl: normalized.coverUrl || null,
      status: "draft",
      meta: toMeta(normalized),
    })
    .returning({ id: projects.id });

  await db.insert(auditLogs).values({
    adminId,
    action: "editorial_create",
    targetType: "editorial",
    targetId: String(row.id),
    after: { title: normalized.title, kind: normalized.kind },
  });

  return { id: row.id };
}

export async function updateEditorial(
  adminId: string,
  id: number,
  input: Partial<EditorialInput>,
): Promise<{ id: number }> {
  const [row] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.type, "editorial"), isNull(projects.deletedAt)))
    .limit(1);
  if (!row) throw new Error("内容不存在或已删除");

  const normalized = normalizeInput(input);
  if (!normalized.title) throw new Error("请填写内容标题");
  if (normalized.kind !== "comic" && !normalized.prompt) throw new Error("请填写提示词");

  const meta = { ...readMeta(row.meta), ...toMeta(normalized) };
  await db
    .update(projects)
    .set({
      title: normalized.title,
      coverUrl: normalized.coverUrl || null,
      meta,
      updateTime: new Date(),
    })
    .where(eq(projects.id, id));

  await db.insert(auditLogs).values({
    adminId,
    action: "editorial_update",
    targetType: "editorial",
    targetId: String(id),
    after: { title: normalized.title, kind: normalized.kind },
  });

  return { id };
}

const ACTION_STATUS: Record<Exclude<EditorialAction, "remove">, EditorialStatus> = {
  submit: "pending",
  approve: "approved",
  reject: "offline",
  offline: "offline",
  publish: "approved",
};

const ALLOWED_FROM: Record<Exclude<EditorialAction, "remove">, EditorialStatus[]> = {
  submit: ["draft", "offline"],
  approve: ["pending"],
  reject: ["pending"],
  offline: ["approved"],
  publish: ["offline"],
};

export async function applyEditorialAction(
  adminId: string,
  input: { action: EditorialAction; ids: number[]; reason?: string },
): Promise<{ affected: number }> {
  const ids = input.ids.filter((id) => Number.isInteger(id) && id > 0);
  if (!ids.length) return { affected: 0 };

  const rows = await db
    .select({ id: projects.id, status: projects.status, meta: projects.meta })
    .from(projects)
    .where(
      and(
        inArray(projects.id, ids),
        eq(projects.type, "editorial"),
        isNull(projects.deletedAt),
      ),
    );
  if (!rows.length) return { affected: 0 };

  const now = new Date();
  const reason = clean(input.reason, 500);

  if (input.action === "remove") {
    await db
      .update(projects)
      .set({ deletedAt: now, updateTime: now })
      .where(inArray(projects.id, rows.map((row) => row.id)));

    await db.insert(auditLogs).values({
      adminId,
      action: "editorial_remove",
      targetType: "editorial",
      targetId: rows.map((row) => row.id).join(","),
    });
    return { affected: rows.length };
  }

  const nextStatus = ACTION_STATUS[input.action];
  if (!nextStatus) throw new Error("不支持的操作");

  const allowed = ALLOWED_FROM[input.action];
  const movable = rows.filter((row) => allowed.includes(normalizeStatus(row.status)));
  if (!movable.length) return { affected: 0 };

  for (const row of movable) {
    const meta = { ...readMeta(row.meta) };
    if (input.action === "reject" || input.action === "offline") {
      meta.reason = reason;
      meta.offlineAt = now.toISOString();
    }
    if (input.action === "approve" || input.action === "publish") {
      meta.reason = "";
      meta.publishedAt = now.toISOString();
    }
    if (input.action === "submit") {
      meta.reason = "";
      meta.submittedAt = now.toISOString();
    }

    await db
      .update(projects)
      .set({ status: nextStatus, meta, updateTime: now })
      .where(eq(projects.id, row.id));
  }

  await db.insert(auditLogs).values({
    adminId,
    action: `editorial_${input.action}`,
    targetType: "editorial",
    targetId: movable.map((row) => row.id).join(","),
    before: { statuses: movable.map((row) => row.status) },
    after: { status: nextStatus, reason },
  });

  return { affected: movable.length };
}
