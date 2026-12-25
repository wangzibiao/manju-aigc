import { and, desc, eq, inArray } from "drizzle-orm";

import { assets, auditLogs, db } from "@/server/db";
import { storageKeyFromUrl } from "@/server/storage";

export type AssetStatus = "enabled" | "disabled";
export type AssetType = "image" | "video" | "audio" | "script";
export type AssetAction = "enable" | "disable" | "remove";

export type AssetInput = {
  title: string;
  type: AssetType;
  category: string;
  url: string;
  tags: string[];
  sort: number;
};

export type AssetItem = AssetInput & {
  id: number;
  status: AssetStatus;
  referenceCount: number;
  createTime: string;
};

export type AssetCounts = {
  all: number;
  enabled: number;
  disabled: number;
};

export type AssetFilters = {
  status: AssetStatus | "all";
  type: AssetType | "all";
  keyword: string;
  page: number;
  pageSize: number;
};

export type AssetListResult = {
  items: AssetItem[];
  total: number;
  page: number;
  pageSize: number;
  counts: AssetCounts;
};

type AssetRow = {
  id: number;
  type: string;
  url: string | null;
  meta: unknown;
  createTime: Date;
};

const STATUSES = new Set<AssetStatus>(["enabled", "disabled"]);
const TYPES = new Set<AssetType>(["image", "video", "audio", "script"]);

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readMeta(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function normalizeStatus(value: unknown): AssetStatus {
  return STATUSES.has(readString(value) as AssetStatus)
    ? (readString(value) as AssetStatus)
    : "enabled";
}

function normalizeType(value: unknown): AssetType {
  const type = readString(value);
  return TYPES.has(type as AssetType) ? (type as AssetType) : "image";
}

function readTags(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => readString(item)).filter(Boolean).slice(0, 8);
  }
  return [];
}

function toAssetItem(row: AssetRow): AssetItem {
  const meta = readMeta(row.meta);
  const referenceCount = Number(meta.referenceCount);
  return {
    id: row.id,
    title: readString(meta.title) || "未命名素材",
    type: normalizeType(row.type),
    category: readString(meta.category) || "公共素材",
    url: row.url?.trim() || readString(meta.url),
    tags: readTags(meta.tags),
    sort: Number.isFinite(Number(meta.sort)) ? Math.trunc(Number(meta.sort)) : 0,
    status: normalizeStatus(meta.status),
    referenceCount: Number.isFinite(referenceCount) ? Math.max(0, Math.trunc(referenceCount)) : 0,
    createTime: row.createTime.toISOString(),
  };
}

function normalizeInput(input: Partial<AssetInput>): AssetInput {
  const tags = Array.isArray(input.tags) ? input.tags : [];
  return {
    title: readString(input.title).slice(0, 120),
    type: normalizeType(input.type),
    category: readString(input.category).slice(0, 32) || "公共素材",
    url: readString(input.url).slice(0, 1024),
    tags: tags.map((tag) => readString(tag).slice(0, 24)).filter(Boolean).slice(0, 8),
    sort: Number.isFinite(Number(input.sort)) ? Math.trunc(Number(input.sort)) : 0,
  };
}

async function loadAssetRows(): Promise<AssetRow[]> {
  return db
    .select({
      id: assets.id,
      type: assets.type,
      url: assets.url,
      meta: assets.meta,
      createTime: assets.createTime,
    })
    .from(assets)
    .where(eq(assets.source, "public"))
    .orderBy(desc(assets.createTime))
    .limit(1000);
}

export async function listAssets(filters: AssetFilters): Promise<AssetListResult> {
  const rows = await loadAssetRows();
  const all = rows.map((row) => toAssetItem(row));

  const counts: AssetCounts = {
    all: all.length,
    enabled: all.filter((item) => item.status === "enabled").length,
    disabled: all.filter((item) => item.status === "disabled").length,
  };

  const keyword = filters.keyword.trim().toLowerCase();
  const filtered = all.filter((item) => {
    if (filters.status !== "all" && item.status !== filters.status) return false;
    if (filters.type !== "all" && item.type !== filters.type) return false;
    if (!keyword) return true;
    return [item.title, item.category, item.url, ...item.tags]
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

export async function listEnabledAssets(type: AssetType | "all" = "all", limit = 60): Promise<AssetItem[]> {
  const rows = await loadAssetRows();
  return rows
    .map((row) => toAssetItem(row))
    .filter((item) => item.status === "enabled" && (type === "all" || item.type === type))
    .sort((a, b) => a.sort - b.sort || b.createTime.localeCompare(a.createTime))
    .slice(0, limit);
}

export async function createAsset(
  adminId: string,
  input: Partial<AssetInput>,
): Promise<{ id: number }> {
  const normalized = normalizeInput(input);
  if (!normalized.title) throw new Error("请填写素材名称");
  if (!normalized.url) throw new Error("请填写素材地址");

  const [row] = await db
    .insert(assets)
    .values({
      externalUserId: "public",
      type: normalized.type,
      url: normalized.url,
      storageKey: storageKeyFromUrl(normalized.url),
      source: "public",
      meta: {
        title: normalized.title,
        category: normalized.category,
        tags: normalized.tags,
        sort: normalized.sort,
        status: "enabled",
        referenceCount: 0,
      },
    })
    .returning({ id: assets.id });

  await db.insert(auditLogs).values({
    adminId,
    action: "asset_create",
    targetType: "public_asset",
    targetId: String(row.id),
    after: { title: normalized.title, type: normalized.type, url: normalized.url },
  });

  return { id: row.id };
}

export async function updateAsset(
  adminId: string,
  id: number,
  input: Partial<AssetInput>,
): Promise<{ id: number }> {
  const [row] = await db
    .select()
    .from(assets)
    .where(and(eq(assets.id, id), eq(assets.source, "public")))
    .limit(1);
  if (!row) throw new Error("素材不存在或已删除");

  const normalized = normalizeInput(input);
  if (!normalized.title) throw new Error("请填写素材名称");
  if (!normalized.url) throw new Error("请填写素材地址");

  const meta = readMeta(row.meta);
  await db
    .update(assets)
    .set({
      type: normalized.type,
      url: normalized.url,
      storageKey: storageKeyFromUrl(normalized.url),
      meta: {
        ...meta,
        title: normalized.title,
        category: normalized.category,
        tags: normalized.tags,
        sort: normalized.sort,
      },
    })
    .where(eq(assets.id, id));

  await db.insert(auditLogs).values({
    adminId,
    action: "asset_update",
    targetType: "public_asset",
    targetId: String(id),
    after: { title: normalized.title, type: normalized.type, url: normalized.url },
  });

  return { id };
}

export async function applyAssetAction(
  adminId: string,
  input: { action: AssetAction; ids: number[] },
): Promise<{ affected: number }> {
  const ids = input.ids.filter((id) => Number.isInteger(id) && id > 0);
  if (!ids.length) return { affected: 0 };

  const rows = await db
    .select({ id: assets.id, meta: assets.meta })
    .from(assets)
    .where(and(inArray(assets.id, ids), eq(assets.source, "public")));
  if (!rows.length) return { affected: 0 };

  if (input.action === "remove") {
    await db.delete(assets).where(inArray(assets.id, rows.map((row) => row.id)));
    await db.insert(auditLogs).values({
      adminId,
      action: "asset_remove",
      targetType: "public_asset",
      targetId: rows.map((row) => row.id).join(","),
    });
    return { affected: rows.length };
  }

  const nextStatus: AssetStatus = input.action === "enable" ? "enabled" : "disabled";
  for (const row of rows) {
    await db
      .update(assets)
      .set({ meta: { ...readMeta(row.meta), status: nextStatus } })
      .where(eq(assets.id, row.id));
  }

  await db.insert(auditLogs).values({
    adminId,
    action: `asset_${input.action}`,
    targetType: "public_asset",
    targetId: rows.map((row) => row.id).join(","),
    after: { status: nextStatus },
  });

  return { affected: rows.length };
}

export async function recordAssetUsage(
  id: number,
  projectId: number,
): Promise<{ id: number; referenceCount: number } | null> {
  if (!Number.isInteger(id) || id <= 0) return null;
  const [row] = await db
    .select({ id: assets.id, meta: assets.meta })
    .from(assets)
    .where(and(eq(assets.id, id), eq(assets.source, "public")))
    .limit(1);
  if (!row) return null;

  const meta = readMeta(row.meta);
  if (normalizeStatus(meta.status) !== "enabled") return null;

  const nextCount = Math.max(0, Math.trunc(Number(meta.referenceCount) || 0)) + 1;
  await db
    .update(assets)
    .set({
      meta: {
        ...meta,
        referenceCount: nextCount,
        lastUsedProjectId: Number.isInteger(projectId) && projectId > 0 ? projectId : undefined,
        lastUsedAt: new Date().toISOString(),
      },
    })
    .where(eq(assets.id, id));

  return { id, referenceCount: nextCount };
}
