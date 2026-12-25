import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";

import { GET as listRoute, POST as createRoute } from "@/app/api/front/products/route";
import { GET as accessRoute } from "@/app/api/front/products/access/route";
import { GET as productRunsRoute } from "@/app/api/front/products/[id]/runs/route";
import { GET as detailRoute } from "@/app/api/front/products/[id]/route";
import {
  POST as addAssetRoute,
} from "@/app/api/front/products/[id]/assets/route";
import { DELETE as removeAssetRoute } from "@/app/api/front/products/[id]/assets/[assetId]/route";
import { GET as siteConfigRoute } from "@/app/api/front/site-config/route";
import { db } from "@/server/db";
import { productAssets, products, runs, userSessions, users } from "@/server/db/schema";
import { issueUserSession } from "@/server/user-store";
import {
  ProductError,
  addProductAsset,
  createProduct,
  deleteProduct,
  getProduct,
  listProductAssets,
  listProducts,
  removeProductAsset,
  updateProduct,
  updateProductAsset,
} from "@/server/products";
import { productWorkbenchEnabled } from "@/server/products-access";

const createdProductIds: number[] = [];
let owner: number;
let stranger: number;

class TestContext {
  suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  async createUser(label: string) {
    const [row] = await db
      .insert(users)
      .values({
        username: `zz_${this.suffix}_${label}`.slice(0, 40).toLowerCase(),
        passwordHash: "test",
        nickname: `商品测试 ${label}`,
        updateTime: new Date(),
      })
      .returning();
    if (!row) throw new Error("创建测试用户失败");
    return row;
  }

  async cleanup() {
    if (createdProductIds.length) {
      await db.delete(products).where(inArray(products.id, createdProductIds));
    }
    if (owner) await db.delete(runs).where(eq(runs.userId, owner));
    if (owner && stranger) {
      await db.delete(userSessions).where(inArray(userSessions.userId, [owner, stranger]));
      await db.delete(users).where(inArray(users.id, [owner, stranger]));
    }
  }
}

const ctx = new TestContext();

async function newProduct(title: string) {
  const row = await createProduct(owner, {
    title,
    category: "服饰",
    brand: "屾哥",
    priceBand: "99-199",
    sellingPoints: ["透气", "  ", "显瘦"],
    audience: "通勤女性",
    scenes: ["办公室", "周末"],
    complianceNote: "避免绝对化用语",
  });
  createdProductIds.push(row.id);
  return row;
}

beforeAll(async () => {
  const a = await ctx.createUser("owner");
  const b = await ctx.createUser("stranger");
  owner = a.id;
  stranger = b.id;
});

afterAll(async () => {
  await ctx.cleanup();
});

it("建档后可查询，字段做归一化，支持状态与关键词筛选", async () => {
  const product = await newProduct(`zz_${ctx.suffix}_连衣裙`);
  expect(product).toMatchObject({
    title: `zz_${ctx.suffix}_连衣裙`,
    category: "服饰",
    brand: "屾哥",
    price_band: "99-199",
    selling_points: ["透气", "显瘦"],
    scenes: ["办公室", "周末"],
    status: "active",
  });

  const active = await listProducts(owner, { status: "active" });
  expect(active.some((item) => item.id === product.id)).toBe(true);
  expect(active.find((item) => item.id === product.id)?.asset_count).toBe(0);

  const archived = await listProducts(owner, { status: "archived" });
  expect(archived.some((item) => item.id === product.id)).toBe(false);

  const search = await listProducts(owner, { keyword: "屾哥" });
  expect(search.some((item) => item.id === product.id)).toBe(true);

  await updateProduct(owner, product.id, { status: "archived" });
  const afterArchive = await listProducts(owner, { status: "active" });
  expect(afterArchive.some((item) => item.id === product.id)).toBe(false);
});

it("商品可挂素材角色，封面取首张主图，更新素材递增版本", async () => {
  const product = await newProduct(`zz_${ctx.suffix}_主图`);
  const detail = await addProductAsset(owner, product.id, {
    role: "detail",
    url: "/api/media/zz_detail.png",
    name: "详情图",
    sort: 20,
  });
  const main = await addProductAsset(owner, product.id, {
    role: "main",
    url: "https://cdn.example.com/main.png",
    name: "主图",
    sort: 10,
  });

  const detailResult = await getProduct(owner, product.id);
  expect(detailResult.assets.map((item) => item.role)).toEqual(["main", "detail"]);
  const listed = await listProducts(owner, { keyword: product.title });
  expect(listed[0]).toMatchObject({ asset_count: 2, cover_url: main.url });

  const updated = await updateProductAsset(owner, product.id, detail.id, {
    name: "详情图（新版）",
    sort: 5,
  });
  expect(updated.version).toBe(detail.version + 1);
  expect(updated.sort).toBe(5);

  await removeProductAsset(owner, product.id, detail.id);
  expect((await listProductAssets(owner, product.id)).map((item) => item.id)).toEqual([
    main.id,
  ]);
});

it("拒绝非法素材角色与地址，非本人商品不可见", async () => {
  const product = await newProduct(`zz_${ctx.suffix}_隔离`);
  await expect(
    addProductAsset(owner, product.id, { role: "poster", url: "/api/media/a.png" }),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    addProductAsset(owner, product.id, { role: "main", url: "javascript:alert(1)" }),
  ).rejects.toBeInstanceOf(ProductError);

  await expect(getProduct(stranger, product.id)).rejects.toMatchObject({ status: 404 });
  await expect(listProductAssets(stranger, product.id)).rejects.toMatchObject({ status: 404 });
  await expect(
    addProductAsset(stranger, product.id, { role: "main", url: "/api/media/a.png" }),
  ).rejects.toMatchObject({ status: 404 });
  await expect(updateProduct(stranger, product.id, { title: "越权" })).rejects.toMatchObject({
    status: 404,
  });
  await expect(deleteProduct(stranger, product.id)).rejects.toMatchObject({ status: 404 });
});

it("删除商品级联素材，并把关联 Run 的 product_id 置空", async () => {
  const product = await newProduct(`zz_${ctx.suffix}_删除`);
  await addProductAsset(owner, product.id, { role: "main", url: "/api/media/a.png" });
  const [run] = await db
    .insert(runs)
    .values({ userId: owner, productId: product.id, updateTime: new Date() })
    .returning();
  expect(run?.productId).toBe(product.id);

  await deleteProduct(owner, product.id);
  createdProductIds.splice(createdProductIds.indexOf(product.id), 1);

  const assets = await db
    .select()
    .from(productAssets)
    .where(eq(productAssets.productId, product.id));
  expect(assets).toHaveLength(0);

  const [afterRun] = await db.select().from(runs).where(eq(runs.id, run!.id));
  expect(afterRun?.productId).toBeNull();
  if (run) await db.delete(runs).where(eq(runs.id, run.id));
});

it("缺少标题被拒绝，接口未登录返回 401", async () => {
  await expect(createProduct(owner, { title: "  " })).rejects.toMatchObject({ status: 400 });

  const response = await listRoute(new Request("http://local/api/front/products"));
  expect(response.status).toBe(401);
});

it("前台接口按会话用户创建、读取并管理素材", async () => {
  const token = await issueUserSession(owner);
  const headers = {
    "x-user-token": token,
    "content-type": "application/json",
  };

  const createResponse = await createRoute(
    new Request("http://local/api/front/products", {
      method: "POST",
      headers,
      body: JSON.stringify({ title: `zz_${ctx.suffix}_接口商品`, category: "美妆" }),
    }),
  );
  expect(createResponse.status).toBe(200);
  const created = (await createResponse.json()) as { data: { id: number } };
  createdProductIds.push(created.data.id);

  const detailResponse = await detailRoute(
    new Request(`http://local/api/front/products/${created.data.id}`, { headers }),
    { params: Promise.resolve({ id: String(created.data.id) }) },
  );
  expect(detailResponse.status).toBe(200);
  const detail = (await detailResponse.json()) as {
    data: { product: { title: string }; assets: unknown[] };
  };
  expect(detail.data.product.title).toBe(`zz_${ctx.suffix}_接口商品`);
  expect(detail.data.assets).toHaveLength(0);

  const addResponse = await addAssetRoute(
    new Request(`http://local/api/front/products/${created.data.id}/assets`, {
      method: "POST",
      headers,
      body: JSON.stringify({ role: "main", url: "/api/media/api.png" }),
    }),
    { params: Promise.resolve({ id: String(created.data.id) }) },
  );
  expect(addResponse.status).toBe(200);
  const asset = (await addResponse.json()) as { data: { id: number } };

  const removeResponse = await removeAssetRoute(
    new Request(`http://local/api/front/products/${created.data.id}/assets/${asset.data.id}`, {
      method: "DELETE",
      headers,
    }),
    {
      params: Promise.resolve({
        id: String(created.data.id),
        assetId: String(asset.data.id),
      }),
    },
  );
  expect(removeResponse.status).toBe(200);
});

it("商品工作台对所有登录用户开放，站点配置不下发历史白名单", async () => {
  expect(await productWorkbenchEnabled(owner)).toBe(true);
  expect(await productWorkbenchEnabled(stranger)).toBe(true);
  expect(await productWorkbenchEnabled(0)).toBe(false);

  const anonymous = await accessRoute(new Request("http://local/api/front/products/access"));
  expect(anonymous.status).toBe(200);
  expect(((await anonymous.json()) as { data: { enabled: boolean } }).data.enabled).toBe(false);

  const ownerAccess = await accessRoute(
    new Request("http://local/api/front/products/access", {
      headers: { "x-user-token": await issueUserSession(owner) },
    }),
  );
  expect(((await ownerAccess.json()) as { data: { enabled: boolean } }).data.enabled).toBe(true);

  const strangerAccess = await accessRoute(
    new Request("http://local/api/front/products/access", {
      headers: { "x-user-token": await issueUserSession(stranger) },
    }),
  );
  expect(((await strangerAccess.json()) as { data: { enabled: boolean } }).data.enabled).toBe(true);

  const allowed = await listRoute(
    new Request("http://local/api/front/products", {
      headers: { "x-user-token": await issueUserSession(stranger) },
    }),
  );
  expect(allowed.status).toBe(200);

  const siteConfig = await siteConfigRoute();
  const config = (await siteConfig.json()) as { data: Record<string, string> };
  expect(config.data["products.workbench_whitelist"]).toBeUndefined();
});

it("商品运行记录接口只返回本商品，其他用户无法读取", async () => {
  const product = await newProduct(`zz_${ctx.suffix}_运行`);
  const [run] = await db
    .insert(runs)
    .values({
      userId: owner,
      productId: product.id,
      kind: "tool",
      recipeKey: "ecom_listing",
      status: "succeeded",
      actualPoints: 12,
      actualCost: "0.010000",
      updateTime: new Date(),
    })
    .returning();

  const params = { params: Promise.resolve({ id: String(product.id) }) };
  const response = await productRunsRoute(
    new Request(`http://local/api/front/products/${product.id}/runs`, {
      headers: { "x-user-token": await issueUserSession(owner) },
    }),
    params,
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    data: { total: number; items: { id: number; actual_points: number }[] };
  };
  expect(body.data.items.map((item) => item.id)).toContain(run?.id);
  expect(body.data.items[0]?.actual_points).toBe(12);

  const denied = await productRunsRoute(
    new Request(`http://local/api/front/products/${product.id}/runs`, {
      headers: { "x-user-token": await issueUserSession(stranger) },
    }),
    params,
  );
  expect(denied.status).toBe(404);
});
