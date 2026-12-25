import { createHash } from "node:crypto";

import { and, desc, eq, sql } from "drizzle-orm";

import { db, siteThemeVersions } from "@/server/db";

export type ThemeTokens = {
  primaryColor: string;
  secondaryColor: string;
  gradientStart: string;
  gradientEnd: string;
  pageBg: string;
  radius: string;
};

export const DEFAULT_THEME_TOKENS: ThemeTokens = {
  primaryColor: "#409eff",
  secondaryColor: "#67c23a",
  gradientStart: "#1e3a8a",
  gradientEnd: "#7c3aed",
  pageBg: "#ffffff",
  radius: "12px",
};

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const RADIUS = /^\d{1,3}px$/;

export type ThemeVersionItem = {
  id: number;
  name: string;
  version: number;
  status: string;
  rolloutPercent: number;
  targetAgentIds: string[];
  tokens: ThemeTokens;
  note: string;
  createdBy: string;
  publishedBy: string;
  publishedAt: string;
  rolledBackAt: string;
  createTime: string;
  updateTime: string;
};

export type ThemeVersionInput = {
  name: string;
  note: string;
  rolloutPercent: number;
  targetAgentIds: string[];
  tokens: unknown;
  createdBy: string;
};

function trimText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** 仅接受合法颜色/圆角，非法值回落到默认令牌，避免注入任意样式。 */
export function normalizeThemeTokens(input: unknown): ThemeTokens {
  const raw = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const pickColor = (key: keyof ThemeTokens): string => {
    const value = typeof raw[key] === "string" ? String(raw[key]).trim() : "";
    return HEX_COLOR.test(value) ? value : DEFAULT_THEME_TOKENS[key];
  };
  const radius = typeof raw.radius === "string" && RADIUS.test(raw.radius.trim())
    ? raw.radius.trim()
    : DEFAULT_THEME_TOKENS.radius;

  return {
    primaryColor: pickColor("primaryColor"),
    secondaryColor: pickColor("secondaryColor"),
    gradientStart: pickColor("gradientStart"),
    gradientEnd: pickColor("gradientEnd"),
    pageBg: pickColor("pageBg"),
    radius,
  };
}

export function normalizeAgentIds(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const ids = new Set<string>();
  for (const item of input) {
    const value = typeof item === "number" ? String(item) : typeof item === "string" ? item.trim() : "";
    if (value && /^\d+$/.test(value) && value !== "0") ids.add(value);
    if (ids.size >= 50) break;
  }
  return [...ids];
}

function rowToItem(row: typeof siteThemeVersions.$inferSelect): ThemeVersionItem {
  return {
    id: row.id,
    name: row.name,
    version: row.version,
    status: row.status,
    rolloutPercent: row.rolloutPercent,
    targetAgentIds: Array.isArray(row.targetAgentIds) ? (row.targetAgentIds as string[]) : [],
    tokens: normalizeThemeTokens(row.tokens),
    note: row.note,
    createdBy: row.createdBy,
    publishedBy: row.publishedBy,
    publishedAt: row.publishedAt ? row.publishedAt.toISOString() : "",
    rolledBackAt: row.rolledBackAt ? row.rolledBackAt.toISOString() : "",
    createTime: row.createTime.toISOString(),
    updateTime: row.updateTime.toISOString(),
  };
}

export async function listThemeVersions(): Promise<ThemeVersionItem[]> {
  const rows = await db
    .select()
    .from(siteThemeVersions)
    .orderBy(desc(siteThemeVersions.updateTime), desc(siteThemeVersions.id))
    .limit(100);
  return rows.map(rowToItem);
}

export async function createThemeVersion(input: ThemeVersionInput): Promise<ThemeVersionItem> {
  const maxRows = await db
    .select({ value: sql<number>`coalesce(max(${siteThemeVersions.version}), 0)::int` })
    .from(siteThemeVersions);
  const nextVersion = Number(maxRows[0]?.value ?? 0) + 1;

  const [row] = await db
    .insert(siteThemeVersions)
    .values({
      name: trimText(input.name, 128) || `主题版本 v${nextVersion}`,
      version: nextVersion,
      status: "draft",
      rolloutPercent: Math.min(100, Math.max(1, Math.round(input.rolloutPercent))),
      targetAgentIds: input.targetAgentIds,
      tokens: normalizeThemeTokens(input.tokens),
      note: trimText(input.note, 500),
      createdBy: input.createdBy,
    })
    .returning();

  return rowToItem(row);
}

export async function updateThemeVersion(
  id: number,
  patch: Partial<ThemeVersionInput>,
): Promise<ThemeVersionItem> {
  const rows = await db.select().from(siteThemeVersions).where(eq(siteThemeVersions.id, id)).limit(1);
  const current = rows[0];
  if (!current) {
    const error = new Error("主题版本不存在") as Error & { status?: number };
    error.status = 404;
    throw error;
  }
  if (current.status !== "draft") {
    const error = new Error("仅草稿版本可编辑") as Error & { status?: number };
    error.status = 400;
    throw error;
  }

  const [row] = await db
    .update(siteThemeVersions)
    .set({
      name: patch.name !== undefined ? trimText(patch.name, 128) || current.name : current.name,
      note: patch.note !== undefined ? trimText(patch.note, 500) : current.note,
      rolloutPercent:
        patch.rolloutPercent !== undefined
          ? Math.min(100, Math.max(1, Math.round(patch.rolloutPercent)))
          : current.rolloutPercent,
      targetAgentIds: patch.targetAgentIds ?? (current.targetAgentIds as string[]),
      tokens: patch.tokens !== undefined ? normalizeThemeTokens(patch.tokens) : normalizeThemeTokens(current.tokens),
      updateTime: new Date(),
    })
    .where(eq(siteThemeVersions.id, id))
    .returning();

  return rowToItem(row);
}

/** 发布：同一时刻只允许一个 published 版本，旧版本标记为 superseded。 */
export async function publishThemeVersion(id: number, publishedBy: string): Promise<ThemeVersionItem> {
  const rows = await db.select().from(siteThemeVersions).where(eq(siteThemeVersions.id, id)).limit(1);
  const current = rows[0];
  if (!current) {
    const error = new Error("主题版本不存在") as Error & { status?: number };
    error.status = 404;
    throw error;
  }
  if (current.status === "published") return rowToItem(current);

  const now = new Date();
  await db
    .update(siteThemeVersions)
    .set({ status: "superseded", supersededAt: now, updateTime: now })
    .where(eq(siteThemeVersions.status, "published"));

  const [row] = await db
    .update(siteThemeVersions)
    .set({ status: "published", publishedBy, publishedAt: now, updateTime: now })
    .where(eq(siteThemeVersions.id, id))
    .returning();

  return rowToItem(row);
}

/** 回滚：把选中的历史版本重新置为 published，当前版本标记 rolled_back。 */
export async function rollbackThemeVersion(id: number, rolledBackBy: string): Promise<ThemeVersionItem> {
  const rows = await db.select().from(siteThemeVersions).where(eq(siteThemeVersions.id, id)).limit(1);
  const target = rows[0];
  if (!target) {
    const error = new Error("主题版本不存在") as Error & { status?: number };
    error.status = 404;
    throw error;
  }
  if (target.status === "published") {
    const error = new Error("该版本已是当前发布版本") as Error & { status?: number };
    error.status = 400;
    throw error;
  }

  const now = new Date();
  await db
    .update(siteThemeVersions)
    .set({ status: "rolled_back", rolledBackAt: now, rolledBackBy, updateTime: now })
    .where(eq(siteThemeVersions.status, "published"));

  const [row] = await db
    .update(siteThemeVersions)
    .set({ status: "published", publishedAt: now, rolledBackAt: now, rolledBackBy, updateTime: now })
    .where(eq(siteThemeVersions.id, id))
    .returning();

  return rowToItem(row);
}

export async function deleteThemeVersion(id: number): Promise<void> {
  const rows = await db.select({ status: siteThemeVersions.status }).from(siteThemeVersions).where(eq(siteThemeVersions.id, id)).limit(1);
  if (!rows[0]) {
    const error = new Error("主题版本不存在") as Error & { status?: number };
    error.status = 404;
    throw error;
  }
  if (rows[0].status !== "draft") {
    const error = new Error("仅草稿版本可删除") as Error & { status?: number };
    error.status = 400;
    throw error;
  }
  await db.delete(siteThemeVersions).where(and(eq(siteThemeVersions.id, id), eq(siteThemeVersions.status, "draft")));
}

export type ResolvedTheme = {
  id: number;
  name: string;
  version: number;
  rolloutPercent: number;
  tokens: ThemeTokens;
};

function bucket(visitorId: string, versionId: number): number {
  const digest = createHash("sha256").update(`${visitorId}:${versionId}`).digest();
  return digest.readUInt32BE(0) % 100;
}

/**
 * 前台读取当前生效主题：
 * 1. 命中代理白名单优先；
 * 2. rolloutPercent < 100 时按 visitorId 稳定分桶，未命中返回 null（回退默认主题）。
 */
export async function resolveTheme(options: {
  visitorId: string;
  agentId: string;
}): Promise<ResolvedTheme | null> {
  const rows = await db
    .select()
    .from(siteThemeVersions)
    .where(eq(siteThemeVersions.status, "published"))
    .orderBy(desc(siteThemeVersions.publishedAt), desc(siteThemeVersions.id))
    .limit(1);
  const current = rows[0];
  if (!current) return null;

  const targetAgentIds = Array.isArray(current.targetAgentIds)
    ? (current.targetAgentIds as string[])
    : [];
  if (targetAgentIds.length > 0 && !targetAgentIds.includes(options.agentId)) {
    return null;
  }
  if (current.rolloutPercent < 100) {
    const visitor = options.visitorId || "anonymous";
    if (bucket(visitor, current.id) >= current.rolloutPercent) return null;
  }

  return {
    id: current.id,
    name: current.name,
    version: current.version,
    rolloutPercent: current.rolloutPercent,
    tokens: normalizeThemeTokens(current.tokens),
  };
}
