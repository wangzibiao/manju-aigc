import { and, desc, eq, ne } from "drizzle-orm";

import { db, tenantDomains } from "@/server/db";

const HOST_PATTERN =
  /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const LOCAL_HOSTS = new Set(["localhost"]);

export type TenantDomainItem = {
  id: number;
  host: string;
  agentId: string;
  brandName: string;
  browserTitle: string;
  logoUrl: string;
  status: number;
  verified: boolean;
  isPrimary: boolean;
  remark: string;
  createdBy: string;
  createTime: string;
  updateTime: string;
};

export type TenantDomainInput = {
  host: string;
  agentId: string;
  brandName: string;
  browserTitle: string;
  logoUrl: string;
  status: number;
  verified: boolean;
  isPrimary: boolean;
  remark: string;
  createdBy: string;
};

/** 统一域名格式：小写、去协议/路径/端口，保留 `www.` 前缀。 */
export function normalizeHost(input: unknown): string {
  if (typeof input !== "string") return "";
  let host = input.trim().toLowerCase();
  host = host.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/:\d+$/, "");
  return host;
}

export function isValidHost(host: string): boolean {
  return LOCAL_HOSTS.has(host) || HOST_PATTERN.test(host);
}

function rowToItem(row: typeof tenantDomains.$inferSelect): TenantDomainItem {
  return {
    id: row.id,
    host: row.host,
    agentId: row.agentId,
    brandName: row.brandName,
    browserTitle: row.browserTitle,
    logoUrl: row.logoUrl ?? "",
    status: row.status,
    verified: row.verified,
    isPrimary: row.isPrimary,
    remark: row.remark,
    createdBy: row.createdBy,
    createTime: row.createTime.toISOString(),
    updateTime: row.updateTime.toISOString(),
  };
}

function httpError(message: string, status: number): Error {
  const error = new Error(message) as Error & { status?: number };
  error.status = status;
  return error;
}

export async function listTenantDomains(agentScope: number | null): Promise<TenantDomainItem[]> {
  const where = agentScope !== null ? eq(tenantDomains.agentId, String(agentScope)) : undefined;
  const rows = await db
    .select()
    .from(tenantDomains)
    .where(where)
    .orderBy(desc(tenantDomains.isPrimary), desc(tenantDomains.updateTime))
    .limit(200);
  return rows.map(rowToItem);
}

export async function createTenantDomain(input: TenantDomainInput): Promise<TenantDomainItem> {
  const host = normalizeHost(input.host);
  if (!isValidHost(host)) throw httpError("域名格式不合法", 400);
  if (input.agentId && !/^\d+$/.test(input.agentId)) throw httpError("代理 ID 不合法", 400);

  const exists = await db.select({ id: tenantDomains.id }).from(tenantDomains).where(eq(tenantDomains.host, host)).limit(1);
  if (exists[0]) throw httpError("该域名已绑定", 400);

  const [row] = await db
    .insert(tenantDomains)
    .values({
      host,
      agentId: input.agentId || "0",
      brandName: input.brandName.slice(0, 128),
      browserTitle: input.browserTitle.slice(0, 255),
      logoUrl: input.logoUrl || null,
      status: input.status === 0 ? 0 : 1,
      verified: input.verified,
      isPrimary: input.isPrimary,
      remark: input.remark.slice(0, 500),
      createdBy: input.createdBy,
    })
    .returning();

  if (row.isPrimary) await clearOtherPrimary(row.agentId, row.id);
  return rowToItem(row);
}

export async function updateTenantDomain(
  id: number,
  patch: Partial<TenantDomainInput>,
  agentScope: number | null,
): Promise<TenantDomainItem> {
  const rows = await db.select().from(tenantDomains).where(eq(tenantDomains.id, id)).limit(1);
  const current = rows[0];
  if (!current) throw httpError("域名不存在", 404);
  if (agentScope !== null && current.agentId !== String(agentScope)) throw httpError("无权操作该域名", 403);

  const nextHost = patch.host !== undefined ? normalizeHost(patch.host) : current.host;
  if (!isValidHost(nextHost)) throw httpError("域名格式不合法", 400);
  if (nextHost !== current.host) {
    const exists = await db.select({ id: tenantDomains.id }).from(tenantDomains).where(eq(tenantDomains.host, nextHost)).limit(1);
    if (exists[0]) throw httpError("该域名已绑定", 400);
  }

  const [row] = await db
    .update(tenantDomains)
    .set({
      host: nextHost,
      brandName: patch.brandName !== undefined ? patch.brandName.slice(0, 128) : current.brandName,
      browserTitle: patch.browserTitle !== undefined ? patch.browserTitle.slice(0, 255) : current.browserTitle,
      logoUrl: patch.logoUrl !== undefined ? patch.logoUrl || null : current.logoUrl,
      status: patch.status !== undefined ? (patch.status === 0 ? 0 : 1) : current.status,
      verified: patch.verified !== undefined ? patch.verified : current.verified,
      isPrimary: patch.isPrimary !== undefined ? patch.isPrimary : current.isPrimary,
      remark: patch.remark !== undefined ? patch.remark.slice(0, 500) : current.remark,
      updateTime: new Date(),
    })
    .where(eq(tenantDomains.id, id))
    .returning();

  if (row.isPrimary) await clearOtherPrimary(row.agentId, row.id);
  return rowToItem(row);
}

async function clearOtherPrimary(agentId: string, keepId: number): Promise<void> {
  await db
    .update(tenantDomains)
    .set({ isPrimary: false, updateTime: new Date() })
    .where(and(eq(tenantDomains.agentId, agentId), ne(tenantDomains.id, keepId), eq(tenantDomains.isPrimary, true)));
}

export async function deleteTenantDomain(id: number, agentScope: number | null): Promise<void> {
  const rows = await db.select({ agentId: tenantDomains.agentId }).from(tenantDomains).where(eq(tenantDomains.id, id)).limit(1);
  if (!rows[0]) throw httpError("域名不存在", 404);
  if (agentScope !== null && rows[0].agentId !== String(agentScope)) throw httpError("无权操作该域名", 403);
  await db.delete(tenantDomains).where(eq(tenantDomains.id, id));
}

export type TenantResolution = {
  host: string;
  agentId: string;
  brandName: string;
  browserTitle: string;
  logoUrl: string;
  isPrimary: boolean;
};

/** 按 Host 解析租户品牌；未登记或停用返回 null，前台回退默认站点配置。 */
export async function resolveTenant(hostInput: unknown): Promise<TenantResolution | null> {
  const host = normalizeHost(hostInput);
  if (!host) return null;
  const rows = await db
    .select()
    .from(tenantDomains)
    .where(and(eq(tenantDomains.host, host), eq(tenantDomains.status, 1)))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    host: row.host,
    agentId: row.agentId,
    brandName: row.brandName,
    browserTitle: row.browserTitle,
    logoUrl: row.logoUrl ?? "",
    isPrimary: row.isPrimary,
  };
}
