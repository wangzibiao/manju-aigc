import { and, asc, desc, eq, ilike, inArray, or } from "drizzle-orm";

import { db } from "@/server/db";
import { productAssets, products } from "@/server/db/schema";

export const PRODUCT_STATUSES = ["active", "archived"] as const;
export const PRODUCT_ASSET_ROLES = ["main", "detail", "scene", "model", "video"] as const;

export type ProductStatus = (typeof PRODUCT_STATUSES)[number];
export type ProductAssetRole = (typeof PRODUCT_ASSET_ROLES)[number];

const PRODUCT_STATUS_SET = new Set<string>(PRODUCT_STATUSES);
const PRODUCT_ASSET_ROLE_SET = new Set<string>(PRODUCT_ASSET_ROLES);

export class ProductError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400,
  ) {
    super(message);
    this.name = "ProductError";
  }
}

export type ProductInput = {
  title?: unknown;
  category?: unknown;
  brand?: unknown;
  priceBand?: unknown;
  sellingPoints?: unknown;
  audience?: unknown;
  scenes?: unknown;
  complianceNote?: unknown;
  status?: unknown;
  meta?: unknown;
};

export type ProductAssetInput = {
  role?: unknown;
  url?: unknown;
  name?: unknown;
  meta?: unknown;
  sort?: unknown;
};

export type ProductListOptions = {
  status?: string;
  keyword?: string;
  limit?: number;
  offset?: number;
};

type ProductRow = typeof products.$inferSelect;
type ProductAssetRow = typeof productAssets.$inferSelect;

function toSeconds(value: Date): number {
  return Math.floor(value.getTime() / 1000);
}

function text(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
}

function textList(value: unknown, maxItems = 30, itemLength = 200): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => text(item, itemLength))
    .filter(Boolean)
    .slice(0, maxItems);
}

function jsonObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function intInRange(value: unknown, fallback: number, min: number, max: number): number {
  const number = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

function normalizeUrl(value: unknown): string {
  const url = text(value, 2048);
  if (!url) throw new ProductError("素材地址不能为空");
  if (!/^(https?:\/\/|\/)/i.test(url) || url.startsWith("//")) {
    throw new ProductError("素材地址只支持站内路径或 http(s) 地址");
  }
  return url;
}

function normalizeStatus(value: unknown, fallback: ProductStatus = "active"): ProductStatus {
  if (value === undefined || value === null || value === "") return fallback;
  const status = String(value);
  if (!PRODUCT_STATUS_SET.has(status)) throw new ProductError("商品状态不合法");
  return status as ProductStatus;
}

function normalizeRole(value: unknown): ProductAssetRole {
  const role = text(value, 16) || "main";
  if (!PRODUCT_ASSET_ROLE_SET.has(role)) throw new ProductError("素材角色不合法");
  return role as ProductAssetRole;
}

export function toProduct(row: ProductRow) {
  return {
    id: row.id,
    user_id: row.userId,
    title: row.title,
    category: row.category,
    brand: row.brand,
    price_band: row.priceBand,
    selling_points: (row.sellingPoints as string[]) ?? [],
    audience: row.audience,
    scenes: (row.scenes as string[]) ?? [],
    compliance_note: row.complianceNote,
    status: row.status,
    meta: (row.meta as Record<string, unknown>) ?? {},
    create_time: toSeconds(row.createTime),
    update_time: toSeconds(row.updateTime),
  };
}

export function toProductAsset(row: ProductAssetRow) {
  return {
    id: row.id,
    product_id: row.productId,
    role: row.role,
    url: row.url,
    name: row.name,
    meta: (row.meta as Record<string, unknown>) ?? {},
    sort: row.sort,
    version: row.version,
    create_time: toSeconds(row.createTime),
    update_time: toSeconds(row.updateTime),
  };
}

async function requireProduct(userId: number, productId: number) {
  if (!Number.isFinite(productId) || productId <= 0) throw new ProductError("商品不存在", 404);
  const [row] = await db
    .select()
    .from(products)
    .where(and(eq(products.id, productId), eq(products.userId, userId)))
    .limit(1);
  if (!row) throw new ProductError("商品不存在", 404);
  return row;
}

async function assetsOf(productIds: number[]) {
  if (!productIds.length) return [];
  return db
    .select()
    .from(productAssets)
    .where(inArray(productAssets.productId, productIds))
    .orderBy(asc(productAssets.sort), asc(productAssets.id));
}

export async function listProducts(userId: number, options: ProductListOptions = {}) {
  const conditions = [eq(products.userId, userId)];
  if (options.status) {
    const status = normalizeStatus(options.status, "active");
    conditions.push(eq(products.status, status));
  }
  const keyword = text(options.keyword, 64);
  if (keyword) {
    const escaped = keyword.replace(/[%_\\]/g, "\\$&");
    const pattern = `%${escaped}%`;
    const match = or(
      ilike(products.title, pattern),
      ilike(products.category, pattern),
      ilike(products.brand, pattern),
    );
    if (match) conditions.push(match);
  }

  const limit = intInRange(options.limit, 50, 1, 200);
  const offset = intInRange(options.offset, 0, 0, 1_000_000);
  const rows = await db
    .select()
    .from(products)
    .where(and(...conditions))
    .orderBy(desc(products.updateTime), desc(products.id))
    .limit(limit)
    .offset(offset);

  const assets = await assetsOf(rows.map((row) => row.id));
  const grouped = new Map<number, ProductAssetRow[]>();
  for (const asset of assets) {
    const list = grouped.get(asset.productId) ?? [];
    list.push(asset);
    grouped.set(asset.productId, list);
  }

  return rows.map((row) => {
    const list = grouped.get(row.id) ?? [];
    const cover = list.find((asset) => asset.role === "main") ?? list[0];
    return {
      ...toProduct(row),
      asset_count: list.length,
      cover_url: cover?.url ?? "",
    };
  });
}

export async function getProduct(userId: number, productId: number) {
  const row = await requireProduct(userId, productId);
  const assets = await assetsOf([row.id]);
  return {
    product: toProduct(row),
    assets: assets.map(toProductAsset),
  };
}

export async function createProduct(userId: number, input: ProductInput) {
  const title = text(input.title, 255);
  if (!title) throw new ProductError("请填写商品标题");

  const [row] = await db
    .insert(products)
    .values({
      userId,
      title,
      category: text(input.category, 64),
      brand: text(input.brand, 128),
      priceBand: text(input.priceBand, 64),
      sellingPoints: textList(input.sellingPoints),
      audience: text(input.audience, 255),
      scenes: textList(input.scenes, 20),
      complianceNote: text(input.complianceNote, 2000),
      status: normalizeStatus(input.status),
      meta: jsonObject(input.meta),
      updateTime: new Date(),
    })
    .returning();
  if (!row) throw new ProductError("创建商品失败");
  return toProduct(row);
}

export async function updateProduct(userId: number, productId: number, input: ProductInput) {
  await requireProduct(userId, productId);
  const patch: Partial<typeof products.$inferInsert> = { updateTime: new Date() };

  if (input.title !== undefined) {
    const title = text(input.title, 255);
    if (!title) throw new ProductError("请填写商品标题");
    patch.title = title;
  }
  if (input.category !== undefined) patch.category = text(input.category, 64);
  if (input.brand !== undefined) patch.brand = text(input.brand, 128);
  if (input.priceBand !== undefined) patch.priceBand = text(input.priceBand, 64);
  if (input.sellingPoints !== undefined) patch.sellingPoints = textList(input.sellingPoints);
  if (input.audience !== undefined) patch.audience = text(input.audience, 255);
  if (input.scenes !== undefined) patch.scenes = textList(input.scenes, 20);
  if (input.complianceNote !== undefined) {
    patch.complianceNote = text(input.complianceNote, 2000);
  }
  if (input.status !== undefined) patch.status = normalizeStatus(input.status);
  if (input.meta !== undefined) patch.meta = jsonObject(input.meta);

  const [row] = await db
    .update(products)
    .set(patch)
    .where(and(eq(products.id, productId), eq(products.userId, userId)))
    .returning();
  if (!row) throw new ProductError("商品不存在", 404);
  return toProduct(row);
}

export async function deleteProduct(userId: number, productId: number) {
  await requireProduct(userId, productId);
  await db
    .delete(products)
    .where(and(eq(products.id, productId), eq(products.userId, userId)));
  return { id: productId };
}

export async function listProductAssets(userId: number, productId: number) {
  await requireProduct(userId, productId);
  const rows = await assetsOf([productId]);
  return rows.map(toProductAsset);
}

export async function addProductAsset(userId: number, productId: number, input: ProductAssetInput) {
  await requireProduct(userId, productId);
  const [row] = await db
    .insert(productAssets)
    .values({
      productId,
      userId,
      role: normalizeRole(input.role),
      url: normalizeUrl(input.url),
      name: text(input.name, 255),
      meta: jsonObject(input.meta),
      sort: intInRange(input.sort, 0, 0, 1_000_000),
      updateTime: new Date(),
    })
    .returning();
  if (!row) throw new ProductError("添加素材失败");
  return toProductAsset(row);
}

export async function updateProductAsset(
  userId: number,
  productId: number,
  assetId: number,
  input: ProductAssetInput,
) {
  await requireProduct(userId, productId);
  const [current] = await db
    .select()
    .from(productAssets)
    .where(and(eq(productAssets.id, assetId), eq(productAssets.productId, productId)))
    .limit(1);
  if (!current) throw new ProductError("素材不存在", 404);

  const patch: Partial<typeof productAssets.$inferInsert> = {
    version: current.version + 1,
    updateTime: new Date(),
  };
  if (input.role !== undefined) patch.role = normalizeRole(input.role);
  if (input.url !== undefined) patch.url = normalizeUrl(input.url);
  if (input.name !== undefined) patch.name = text(input.name, 255);
  if (input.meta !== undefined) patch.meta = jsonObject(input.meta);
  if (input.sort !== undefined) patch.sort = intInRange(input.sort, current.sort, 0, 1_000_000);

  const [row] = await db
    .update(productAssets)
    .set(patch)
    .where(and(eq(productAssets.id, assetId), eq(productAssets.productId, productId)))
    .returning();
  if (!row) throw new ProductError("素材不存在", 404);
  return toProductAsset(row);
}

export async function removeProductAsset(userId: number, productId: number, assetId: number) {
  await requireProduct(userId, productId);
  const [row] = await db
    .delete(productAssets)
    .where(and(eq(productAssets.id, assetId), eq(productAssets.productId, productId)))
    .returning();
  if (!row) throw new ProductError("素材不存在", 404);
  return { id: row.id };
}
