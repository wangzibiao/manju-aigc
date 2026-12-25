import { and, desc, eq, inArray, isNull } from "drizzle-orm";

import { auditLogs, db, projects } from "@/server/db";

export type TemplateStatus = "draft" | "published" | "offline";
export type TemplateAction = "publish" | "offline" | "remove";

export type TemplateInput = {
  title: string;
  subtitle: string;
  category: string;
  coverUrl: string;
  remoteProjectId: number;
  sort: number;
};

export type TemplateItem = TemplateInput & {
  id: number;
  status: TemplateStatus;
  reason: string;
  createTime: string;
  updateTime: string;
};

export type TemplateCounts = {
  all: number;
  draft: number;
  published: number;
  offline: number;
};

export type TemplateFilters = {
  status: TemplateStatus | "all";
  keyword: string;
  page: number;
  pageSize: number;
};

export type TemplateListResult = {
  items: TemplateItem[];
  total: number;
  page: number;
  pageSize: number;
  counts: TemplateCounts;
};

type TemplateRow = {
  id: number;
  title: string | null;
  coverUrl: string | null;
  status: string;
  meta: unknown;
  createTime: Date;
  updateTime: Date;
};

const STATUSES = new Set<TemplateStatus>(["draft", "published", "offline"]);

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readMeta(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function normalizeStatus(value: string): TemplateStatus {
  return STATUSES.has(value as TemplateStatus) ? (value as TemplateStatus) : "draft";
}

function toTemplateItem(row: TemplateRow): TemplateItem | null {
  const meta = readMeta(row.meta);
  const remoteProjectId = Number(meta.remoteProjectId);
  if (!Number.isInteger(remoteProjectId) || remoteProjectId <= 0) return null;

  return {
    id: row.id,
    title: row.title?.trim() || "未命名模板",
    subtitle: readString(meta.subtitle),
    category: readString(meta.category) || "运营模板",
    coverUrl: row.coverUrl?.trim() || readString(meta.coverUrl),
    remoteProjectId,
    sort: Number.isFinite(Number(meta.sort)) ? Math.trunc(Number(meta.sort)) : 0,
    status: normalizeStatus(row.status),
    reason: readString(meta.reason),
    createTime: row.createTime.toISOString(),
    updateTime: row.updateTime.toISOString(),
  };
}

function normalizeInput(input: Partial<TemplateInput>): TemplateInput {
  return {
    title: readString(input.title).slice(0, 120),
    subtitle: readString(input.subtitle).slice(0, 200),
    category: readString(input.category).slice(0, 32) || "运营模板",
    coverUrl: readString(input.coverUrl).slice(0, 1024),
    remoteProjectId: Math.trunc(Number(input.remoteProjectId) || 0),
    sort: Number.isFinite(Number(input.sort)) ? Math.trunc(Number(input.sort)) : 0,
  };
}

function toMeta(input: TemplateInput): Record<string, unknown> {
  return {
    remoteProjectId: input.remoteProjectId,
    subtitle: input.subtitle,
    category: input.category,
    sort: input.sort,
  };
}

async function loadTemplateRows(): Promise<TemplateRow[]> {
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
    .where(and(eq(projects.type, "editorial_template"), isNull(projects.deletedAt)))
    .orderBy(desc(projects.updateTime))
    .limit(1000);
}

export async function listTemplates(filters: TemplateFilters): Promise<TemplateListResult> {
  const rows = await loadTemplateRows();
  const all = rows
    .map((row) => toTemplateItem(row))
    .filter((item): item is TemplateItem => item !== null);

  const counts: TemplateCounts = {
    all: all.length,
    draft: all.filter((item) => item.status === "draft").length,
    published: all.filter((item) => item.status === "published").length,
    offline: all.filter((item) => item.status === "offline").length,
  };

  const keyword = filters.keyword.trim().toLowerCase();
  const filtered = all.filter((item) => {
    if (filters.status !== "all" && item.status !== filters.status) return false;
    if (!keyword) return true;
    return [item.title, item.subtitle, item.category, String(item.remoteProjectId)]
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

export async function listPublishedTemplates(limit = 24): Promise<TemplateItem[]> {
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
        eq(projects.type, "editorial_template"),
        eq(projects.status, "published"),
        isNull(projects.deletedAt),
      ),
    )
    .orderBy(desc(projects.updateTime))
    .limit(100);

  return rows
    .map((row) => toTemplateItem(row))
    .filter((item): item is TemplateItem => item !== null)
    .sort((a, b) => a.sort - b.sort || b.updateTime.localeCompare(a.updateTime))
    .slice(0, limit);
}

export async function createTemplate(
  adminId: string,
  input: Partial<TemplateInput>,
): Promise<{ id: number }> {
  const normalized = normalizeInput(input);
  if (!normalized.title) throw new Error("请填写模板名称");
  if (!normalized.remoteProjectId) throw new Error("请填写有效的漫剧模板 ID");

  const [row] = await db
    .insert(projects)
    .values({
      externalUserId: `admin-${adminId}`,
      type: "editorial_template",
      title: normalized.title,
      coverUrl: normalized.coverUrl || null,
      status: "draft",
      meta: toMeta(normalized),
    })
    .returning({ id: projects.id });

  await db.insert(auditLogs).values({
    adminId,
    action: "template_create",
    targetType: "editorial_template",
    targetId: String(row.id),
    after: { title: normalized.title, remoteProjectId: normalized.remoteProjectId },
  });

  return { id: row.id };
}

export async function updateTemplate(
  adminId: string,
  id: number,
  input: Partial<TemplateInput>,
): Promise<{ id: number }> {
  const [row] = await db
    .select()
    .from(projects)
    .where(
      and(eq(projects.id, id), eq(projects.type, "editorial_template"), isNull(projects.deletedAt)),
    )
    .limit(1);
  if (!row) throw new Error("模板不存在或已删除");

  const normalized = normalizeInput(input);
  if (!normalized.title) throw new Error("请填写模板名称");
  if (!normalized.remoteProjectId) throw new Error("请填写有效的漫剧模板 ID");

  await db
    .update(projects)
    .set({
      title: normalized.title,
      coverUrl: normalized.coverUrl || null,
      meta: { ...readMeta(row.meta), ...toMeta(normalized) },
      updateTime: new Date(),
    })
    .where(eq(projects.id, id));

  await db.insert(auditLogs).values({
    adminId,
    action: "template_update",
    targetType: "editorial_template",
    targetId: String(id),
    after: { title: normalized.title, remoteProjectId: normalized.remoteProjectId },
  });

  return { id };
}

export async function applyTemplateAction(
  adminId: string,
  input: { action: TemplateAction; ids: number[] },
): Promise<{ affected: number }> {
  const ids = input.ids.filter((id) => Number.isInteger(id) && id > 0);
  if (!ids.length) return { affected: 0 };

  const rows = await db
    .select({ id: projects.id, status: projects.status, meta: projects.meta })
    .from(projects)
    .where(
      and(
        inArray(projects.id, ids),
        eq(projects.type, "editorial_template"),
        isNull(projects.deletedAt),
      ),
    );
  if (!rows.length) return { affected: 0 };

  const now = new Date();

  if (input.action === "remove") {
    await db
      .update(projects)
      .set({ deletedAt: now, updateTime: now })
      .where(inArray(projects.id, rows.map((row) => row.id)));

    await db.insert(auditLogs).values({
      adminId,
      action: "template_remove",
      targetType: "editorial_template",
      targetId: rows.map((row) => row.id).join(","),
    });
    return { affected: rows.length };
  }

  const nextStatus: TemplateStatus = input.action === "publish" ? "published" : "offline";
  const allowed: TemplateStatus[] =
    input.action === "publish" ? ["draft", "offline"] : ["published"];
  const movable = rows.filter((row) => allowed.includes(normalizeStatus(row.status)));
  if (!movable.length) return { affected: 0 };

  for (const row of movable) {
    const meta = { ...readMeta(row.meta) };
    if (input.action === "publish") {
      meta.publishedAt = now.toISOString();
      meta.reason = "";
    } else {
      meta.offlineAt = now.toISOString();
    }
    await db
      .update(projects)
      .set({ status: nextStatus, meta, updateTime: now })
      .where(eq(projects.id, row.id));
  }

  await db.insert(auditLogs).values({
    adminId,
    action: `template_${input.action}`,
    targetType: "editorial_template",
    targetId: movable.map((row) => row.id).join(","),
    after: { status: nextStatus },
  });

  return { affected: movable.length };
}
