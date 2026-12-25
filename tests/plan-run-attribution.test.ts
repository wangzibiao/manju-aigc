import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { apiConfigs, modelCalls, products, runs } from "@/server/db/schema";
import { createProduct } from "@/server/products";
import { DETAIL_PAGE_RECIPE, planDetailPage } from "@/server/production/detail-pages";
import { GRAPHIC_PACK_RECIPE, planGraphicPack } from "@/server/production/graphic-packs";
import { MAIN_IMAGE_SUITE_RECIPE, planMainImageSuite } from "@/server/production/main-images";

import { TestContext } from "./helpers";

const ctx = new TestContext();
const serverDelayMs = 30;
const userIds: number[] = [];
const productIds: number[] = [];
let configId = 0;
let server: ReturnType<typeof createServer>;
let base = "";

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
}

async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const pathname = new URL(req.url ?? "/", "http://local").pathname;
  if (pathname.endsWith("/chat/completions")) {
    await readBody(req);
    await new Promise((resolve) => setTimeout(resolve, serverDelayMs));
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ message: { content: "方案归因测试输出" } }],
        usage: { prompt_tokens: 10, completion_tokens: 8 },
      }),
    );
    return;
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: { message: "not found" } }));
}

beforeAll(async () => {
  server = createServer((req, res) => {
    void handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const [config] = await db
    .insert(apiConfigs)
    .values({
      name: ctx.name("attribution_config"),
      provider: "mock",
      baseUrl: base,
      apiKey: "test-key",
      model: "mock-chat",
      status: 1,
      config: {
        scene: "copy_generate",
        priority: -100,
        params: {
          input_price_per_1k_cents: 100,
          output_price_per_1k_cents: 200,
        },
      },
    })
    .returning();
  if (!config) throw new Error("创建接口配置失败");
  configId = config.id;
}, 60_000);

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (userIds.length) {
    await db.delete(modelCalls).where(inArray(modelCalls.userId, userIds));
    await db.delete(runs).where(inArray(runs.userId, userIds));
  }
  if (productIds.length) await db.delete(products).where(inArray(products.id, productIds));
  if (configId) await db.delete(apiConfigs).where(eq(apiConfigs.id, configId));
  await ctx.cleanup();
}, 60_000);

async function setupProduct(owner: number, title: string) {
  const row = await createProduct(owner, {
    title,
    category: "服饰",
    brand: "屾哥",
    priceBand: "99-199",
    sellingPoints: ["透气", "冰丝"],
    audience: "通勤女性",
    scenes: ["办公室"],
  });
  productIds.push(row.id);
  return row;
}

async function assertRunAttribution(
  owner: number,
  runId: number,
  recipeKey: string,
  expectedCalls: number,
): Promise<void> {
  const [run] = await db
    .select()
    .from(runs)
    .where(and(eq(runs.id, runId), eq(runs.userId, owner)));
  expect(run).toBeTruthy();
  expect(run.recipeKey).toBe(recipeKey);
  expect(run.status).toBe("succeeded");
  expect(run.startedAt).toBeTruthy();
  expect(run.finishedAt).toBeTruthy();
  expect(run.finishedAt!.getTime() - run.startedAt!.getTime()).toBeGreaterThanOrEqual(
    serverDelayMs - 5,
  );

  const calls = await db
    .select()
    .from(modelCalls)
    .where(and(eq(modelCalls.userId, owner), eq(modelCalls.runId, runId)));
  expect(calls).toHaveLength(expectedCalls);
  expect(calls.every((call) => call.capability === "text.generate")).toBe(true);
  expect(calls.every((call) => call.status === "succeeded")).toBe(true);

  const rawSum = calls.reduce((sum, call) => sum + Number(call.rawCost), 0);
  expect(rawSum).toBeCloseTo(0.026 * expectedCalls, 6);
  expect(Number(run.actualCost)).toBeCloseTo(rawSum, 6);
  expect(Number(run.actualCost)).toBeGreaterThan(0);
}

describe("方案阶段成本与耗时归因", () => {
  it("主图套装、详情页、图文包方案阶段的模型调用归属到方案 Run", async () => {
    const user = await ctx.createUser("attribution");
    userIds.push(user.id);

    const mainProduct = await setupProduct(user.id, `zz_${ctx.suffix}_归因主图`);
    const suite = await planMainImageSuite(user.id, mainProduct.id, { platform: "taobao" });
    await assertRunAttribution(user.id, suite.run_id, MAIN_IMAGE_SUITE_RECIPE, 1);

    const detailProduct = await setupProduct(user.id, `zz_${ctx.suffix}_归因详情`);
    const page = await planDetailPage(user.id, detailProduct.id, { platform: "taobao" });
    await assertRunAttribution(user.id, page.run_id, DETAIL_PAGE_RECIPE, 1);

    const graphicProduct = await setupProduct(user.id, `zz_${ctx.suffix}_归因图文`);
    const pack = await planGraphicPack(user.id, graphicProduct.id, {
      platform: "xiaohongshu",
    });
    await assertRunAttribution(user.id, pack.run_id, GRAPHIC_PACK_RECIPE, 2);
  }, 120_000);
});
