import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { inArray } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { GET as adminClientsGet, POST as adminClientsPost } from "@/app/api/admin/open-api/clients/route";
import { PATCH as adminClientPatch } from "@/app/api/admin/open-api/clients/[id]/route";
import { GET as deliverablesGet } from "@/app/api/open/v1/deliverables/route";
import { GET as deliverableGet } from "@/app/api/open/v1/deliverables/[id]/route";
import { GET as deliverableExportGet } from "@/app/api/open/v1/deliverables/[id]/export/route";
import { GET as runsGet, POST as runsPost } from "@/app/api/open/v1/runs/route";
import { GET as runGet } from "@/app/api/open/v1/runs/[id]/route";
import { GET as runExportGet } from "@/app/api/open/v1/runs/[id]/export/route";
import { loginAdmin } from "@/server/admin-auth";
import { db } from "@/server/db";
import {
  apiClients,
  apiRequestLogs,
  deliverables,
  products,
  runs,
  users,
} from "@/server/db/schema";
import { createApiClient, updateApiClient } from "@/server/open-api";
import { createProduct } from "@/server/products";
import { deleteStoredMedia, uploadRoot } from "@/server/storage";
import { createProductBatch } from "@/server/production/product-batch";
import { createScenario, publishScenarioVersion } from "@/server/scenarios/store";
import {
  createSkill,
  publishSkillVersion,
  type SkillVersionContent,
} from "@/server/skills/versioning";

import { TestContext, adminRequest } from "./helpers";

const ctx = new TestContext();

vi.mock("@/server/ai", () => ({
  optionalScene: vi.fn(async () => null),
  chatCompletion: vi.fn(),
  parseJsonLoose: vi.fn(() => null),
  generateReverseCopy: vi.fn(),
  analyzeImageWithVision: vi.fn(),
}));

type ZipFile = { name: string; data: Buffer };

function readZip(buffer: Buffer): ZipFile[] {
  const eocd = buffer.length - 22;
  expect(buffer.readUInt32LE(eocd)).toBe(0x06054b50);
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const files: ZipFile[] = [];
  for (let index = 0; index < count; index += 1) {
    expect(buffer.readUInt32LE(offset)).toBe(0x02014b50);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    expect(buffer.readUInt32LE(localOffset)).toBe(0x04034b50);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const size = buffer.readUInt32LE(localOffset + 18);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    files.push({ name, data: buffer.subarray(dataStart, dataStart + size) });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

function openRequest(
  path: string,
  key: string,
  options: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Request {
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(options.headers ?? {}),
  };
  if (key) headers.Authorization = `Bearer ${key}`;
  let payload: string | undefined;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = typeof options.body === "string" ? options.body : JSON.stringify(options.body);
  }
  return new Request(`http://local${path}`, {
    method: options.method ?? "GET",
    headers,
    body: payload,
  });
}

type Envelope<T> = { code: number; message: string; data: T };

const uploadedUrls: string[] = [];
const productIds: number[] = [];
const clientIds: number[] = [];

let ownerId = 0;
let strangerId = 0;
let productAId = 0;
let productBId = 0;
let strangerProductId = 0;
let ownerRun1Id = 0;
let ownerRun2Id = 0;
let strangerRunId = 0;
let ownerDeliverable1Id = 0;
let ownerDeliverable2Id = 0;
let strangerDeliverableId = 0;
let batchRunId = 0;
let skillSlug = "";
let scenarioSlug = "";

let ownerSecret = "";
let ownerClientId = 0;
let readOnlySecret = "";
let strangerSecret = "";
let legacySecret = "";
let legacyClientId = 0;
let limitedSecret = "";
let disabledSecret = "";
let superToken = "";

let fileSeq = 0;

async function localImage(): Promise<string> {
  fileSeq += 1;
  const folder = "open-api-test";
  const name = `open-${ctx.suffix}-${fileSeq}.png`;
  const file = path.join(uploadRoot(), folder, name);
  await mkdir(path.dirname(file), { recursive: true });
  const buffer = await sharp({
    create: { width: 800, height: 800, channels: 3, background: { r: 210, g: 190, b: 170 } },
  })
    .png()
    .toBuffer();
  await writeFile(file, buffer);
  const url = `/api/media/${folder}/${name}`;
  uploadedUrls.push(url);
  return url;
}

async function newProduct(userId: number, title: string) {
  const row = await createProduct(userId, {
    title,
    category: "服饰",
    brand: "屾哥",
    priceBand: "99-199",
    sellingPoints: ["透气"],
    audience: "通勤女性",
    scenes: ["办公室"],
  });
  productIds.push(row.id);
  return row;
}

async function seedRun(input: {
  userId: number;
  productId: number | null;
  kind?: string;
  recipeKey?: string;
  status: string;
  inputs?: Record<string, unknown>;
}) {
  const [row] = await db
    .insert(runs)
    .values({
      userId: input.userId,
      kind: input.kind ?? "tool",
      recipeKey: input.recipeKey ?? "",
      productId: input.productId,
      status: input.status,
      estimatePoints: 10,
      actualPoints: input.status === "succeeded" ? 10 : 0,
      actualCost: input.status === "succeeded" ? "0.25" : "0",
      inputs: input.inputs ?? {},
      output: input.status === "succeeded" ? { ok: true } : {},
      startedAt: new Date(),
      finishedAt: input.status === "succeeded" || input.status === "failed" ? new Date() : null,
    })
    .returning();
  if (!row) throw new Error("创建测试 Run 失败");
  ctx.trackRunId(row.id);
  return row;
}

async function seedDeliverable(input: {
  userId: number;
  runId: number;
  type: string;
  channel: string;
  title: string;
  status: string;
  qaStatus: string;
  url: string;
  recipe: string;
}) {
  const renders = input.type === "article" ? [] : [{ url: input.url, width: 1242, height: 6000 }];
  const [row] = await db
    .insert(deliverables)
    .values({
      userId: input.userId,
      runId: input.runId,
      type: input.type,
      channel: input.channel,
      title: input.title,
      status: input.status,
      qaStatus: input.qaStatus,
      assets: [{ key: "main", url: input.url }],
      spec: { recipe: input.recipe, expected_items: 1 },
      qaReport: { renders },
    })
    .returning();
  if (!row) throw new Error("创建测试成品失败");
  return row;
}

async function newClient(input: {
  name: string;
  userId?: number | null;
  scopes: string[];
  rateLimitPerMin?: number;
}) {
  const result = await createApiClient({
    name: `${ctx.name(input.name)}`,
    userId: input.userId,
    scopes: input.scopes,
    rateLimitPerMin: input.rateLimitPerMin ?? 120,
    remark: "open api test",
    createdBy: "zz_test_admin",
  });
  clientIds.push(result.client.id);
  return result;
}

async function expectJson<T>(response: Response): Promise<Envelope<T>> {
  return (await response.json()) as Envelope<T>;
}

beforeAll(async () => {
  const owner = await ctx.createUser("openapi_owner");
  const stranger = await ctx.createUser("openapi_stranger");
  ownerId = owner.id;
  strangerId = stranger.id;
  await db.update(users).set({ points: 500 }).where(inArray(users.id, [ownerId, strangerId]));

  const productA = await newProduct(ownerId, `zz_${ctx.suffix}_开放主图商品`);
  const productB = await newProduct(ownerId, `zz_${ctx.suffix}_开放长文商品`);
  const strangerProduct = await newProduct(strangerId, `zz_${ctx.suffix}_他人商品`);
  productAId = productA.id;
  productBId = productB.id;
  strangerProductId = strangerProduct.id;

  const run1 = await seedRun({
    userId: ownerId,
    productId: productAId,
    status: "succeeded",
    inputs: { topic: "咖啡" },
  });
  const run2 = await seedRun({
    userId: ownerId,
    productId: productBId,
    status: "failed",
    inputs: { topic: "茶饮" },
  });
  const strangerRun = await seedRun({
    userId: strangerId,
    productId: strangerProductId,
    status: "succeeded",
  });
  ownerRun1Id = run1.id;
  ownerRun2Id = run2.id;
  strangerRunId = strangerRun.id;

  const url = await localImage();
  const url2 = await localImage();
  const url3 = await localImage();
  const deliverable1 = await seedDeliverable({
    userId: ownerId,
    runId: ownerRun1Id,
    type: "image_set",
    channel: "taobao_main",
    title: "开放主图",
    status: "ready",
    qaStatus: "passed",
    url,
    recipe: "main_image_suite",
  });
  const deliverable2 = await seedDeliverable({
    userId: ownerId,
    runId: ownerRun2Id,
    type: "article",
    channel: "xiaohongshu_main",
    title: "开放种草长文",
    status: "draft",
    qaStatus: "pending",
    url: url2,
    recipe: "graphic_pack",
  });
  const strangerDeliverable = await seedDeliverable({
    userId: strangerId,
    runId: strangerRunId,
    type: "image_set",
    channel: "taobao_main",
    title: "他人成品",
    status: "ready",
    qaStatus: "passed",
    url: url3,
    recipe: "main_image_suite",
  });
  ownerDeliverable1Id = deliverable1.id;
  ownerDeliverable2Id = deliverable2.id;
  strangerDeliverableId = strangerDeliverable.id;

  const skillContent: SkillVersionContent = {
    executorType: "atomic",
    inputSchema: {
      type: "object",
      properties: { topic: { type: "string" } },
    },
    systemPrompt: "你是电商视觉助手",
    userPromptTemplate: "画一张{{topic}}主图",
  };
  const createdSkill = await createSkill({
    slug: ctx.name("openapi_skill"),
    name: "开放 API 测试 Skill",
    createdBy: "zz_test_admin",
    content: skillContent,
  });
  ctx.trackSkillId(createdSkill.skill.id);
  await publishSkillVersion(createdSkill.skill.id, 1, "zz_test_admin");
  skillSlug = createdSkill.skill.slug;

  const createdScenario = await createScenario({
    slug: ctx.name("openapi_scenario"),
    title: "开放 API 测试场景",
    createdBy: "zz_test_admin",
    content: {
      executionMode: "composite_dag",
      stepsConfig: [
        {
          skillSlug,
          skillVersion: 1,
          stepKey: "root",
          dependsOn: [],
          inputs: { topic: "咖啡" },
        },
      ],
    },
  });
  ctx.trackScenarioId(createdScenario.scenario.id);
  await publishScenarioVersion(createdScenario.scenario.id, 1, "zz_test_admin");
  scenarioSlug = createdScenario.scenario.slug;

  const batch = await createProductBatch(ownerId, {
    recipe: "main_images",
    platform: "taobao",
    product_ids: [productAId, productBId],
    style_note: "清爽通勤风",
  });
  batchRunId = batch.run_id;
  ctx.trackRunId(batch.run_id);
  const [batchRun] = await db.select().from(runs).where(inArray(runs.id, [batchRunId]));
  const output = (batchRun?.output ?? {}) as Record<string, unknown>;
  const rawItems = Array.isArray(output.items) ? (output.items as Record<string, unknown>[]) : [];
  const now = Date.now();
  const items = rawItems.map((item) => ({
    ...item,
    status: "succeeded",
    child_run_id: item.product_id === productAId ? ownerRun1Id : ownerRun2Id,
    started_at: now,
    finished_at: now,
  }));
  await db
    .update(runs)
    .set({ status: "succeeded", output: { ...output, items }, updateTime: new Date() })
    .where(inArray(runs.id, [batchRunId]));

  const ownerClient = await newClient({
    name: "owner_full",
    userId: ownerId,
    scopes: [
      "runs:read",
      "runs:write",
      "deliverables:read",
      "deliverables:export",
      "events:read",
    ],
  });
  ownerSecret = ownerClient.secret;
  ownerClientId = ownerClient.client.id;

  const readOnly = await newClient({
    name: "owner_readonly",
    userId: ownerId,
    scopes: ["runs:read", "deliverables:read"],
  });
  readOnlySecret = readOnly.secret;

  const strangerClient = await newClient({
    name: "stranger_full",
    userId: strangerId,
    scopes: ["runs:read", "runs:write", "deliverables:read", "deliverables:export"],
  });
  strangerSecret = strangerClient.secret;

  const legacy = await newClient({
    name: "legacy_unbound",
    scopes: ["events:read"],
  });
  legacySecret = legacy.secret;
  legacyClientId = legacy.client.id;
  await db
    .update(apiClients)
    .set({ scopes: ["runs:read"] })
    .where(inArray(apiClients.id, [legacyClientId]));

  const limited = await newClient({
    name: "owner_limited",
    userId: ownerId,
    scopes: ["runs:read"],
    rateLimitPerMin: 1,
  });
  limitedSecret = limited.secret;

  const disabled = await newClient({
    name: "owner_disabled",
    userId: ownerId,
    scopes: ["runs:read"],
  });
  disabledSecret = disabled.secret;
  await updateApiClient(disabled.client.id, { status: "disabled" });

  const admin = await ctx.createAdmin("super_admin");
  superToken = (await loginAdmin({ username: admin.username, password: admin.password })).token;
}, 120_000);

afterAll(async () => {
  await ctx.cleanup();
  if (clientIds.length) {
    await db.delete(apiRequestLogs).where(inArray(apiRequestLogs.clientId, clientIds));
    await db.delete(apiClients).where(inArray(apiClients.id, clientIds));
  }
  if (productIds.length) await db.delete(products).where(inArray(products.id, productIds));
  for (const url of uploadedUrls) await deleteStoredMedia(url).catch(() => undefined);
}, 120_000);

describe("开放 API 管理员配置", () => {
  it("管理员接口返回新权限范围并校验绑定账号", async () => {
    const listResponse = await adminClientsGet(
      adminRequest("/api/admin/open-api/clients", superToken),
    );
    expect(listResponse.status).toBe(200);
    const listBody = await expectJson<{
      items: Array<{ id: number; userId: number | null; ownerUsername: string }>;
      scopes: string[];
      ownerScopes: string[];
    }>(listResponse);
    expect(listBody.data.scopes).toEqual(
      expect.arrayContaining([
        "runs:read",
        "runs:write",
        "deliverables:read",
        "deliverables:export",
      ]),
    );
    expect(listBody.data.ownerScopes).toEqual(
      expect.arrayContaining(["runs:read", "runs:write", "deliverables:read", "deliverables:export"]),
    );
    const ownerItem = listBody.data.items.find((item) => item.id === ownerClientId);
    expect(ownerItem).toMatchObject({ userId: ownerId, ownerUsername: expect.stringContaining("openapi_owner") });

    const missingOwner = await adminClientsPost(
      adminRequest("/api/admin/open-api/clients", superToken, {
        method: "POST",
        body: { name: "unbound_prod", scopes: ["runs:read"] },
      }),
    );
    expect(missingOwner.status).toBe(400);
    expect((await expectJson<null>(missingOwner)).message).toContain("绑定用户");

    const unknownOwner = await adminClientsPost(
      adminRequest("/api/admin/open-api/clients", superToken, {
        method: "POST",
        body: { name: "unknown_owner", userId: 999_999_999, scopes: ["runs:read"] },
      }),
    );
    expect(unknownOwner.status).toBe(400);
    expect((await expectJson<null>(unknownOwner)).message).toContain("绑定用户不存在");

    const createdResponse = await adminClientsPost(
      adminRequest("/api/admin/open-api/clients", superToken, {
        method: "POST",
        body: {
          name: `admin_created_${ctx.suffix}`,
          userId: ownerId,
          scopes: ["runs:read", "deliverables:export"],
          rateLimitPerMin: 30,
          remark: "admin route",
        },
      }),
    );
    expect(createdResponse.status).toBe(200);
    const createdBody = await expectJson<{
      client: { id: number; userId: number | null; ownerUsername: string; scopes: string[] };
      secret: string;
    }>(createdResponse);
    expect(createdBody.code).toBe(0);
    expect(createdBody.data.secret.startsWith("mj_live_")).toBe(true);
    expect(createdBody.data.client).toMatchObject({
      userId: ownerId,
      ownerUsername: expect.stringContaining("openapi_owner"),
      scopes: ["runs:read", "deliverables:export"],
    });
    clientIds.push(createdBody.data.client.id);

    const adminCreatedId = createdBody.data.client.id;
    const stored = await db
      .select({ keyHash: apiClients.keyHash, keyPrefix: apiClients.keyPrefix, userId: apiClients.userId })
      .from(apiClients)
      .where(inArray(apiClients.id, [adminCreatedId]));
    expect(stored[0]?.keyHash).not.toBe(createdBody.data.secret);
    expect(stored[0]?.keyHash).toHaveLength(64);
    expect(stored[0]?.keyPrefix).toBe(createdBody.data.secret.slice(0, 16));
    expect(stored[0]?.userId).toBe(ownerId);

    const clearOwner = await adminClientPatch(
      adminRequest(`/api/admin/open-api/clients/${adminCreatedId}`, superToken, {
        method: "PATCH",
        body: { userId: null },
      }),
      { params: Promise.resolve({ id: String(adminCreatedId) }) },
    );
    expect(clearOwner.status).toBe(400);
    expect((await expectJson<null>(clearOwner)).message).toContain("绑定用户");

    const candidate = await newClient({ name: "rebind_candidate", scopes: ["events:read"] });
    const rebind = await adminClientPatch(
      adminRequest(`/api/admin/open-api/clients/${candidate.client.id}`, superToken, {
        method: "PATCH",
        body: { userId: ownerId, scopes: ["runs:read"] },
      }),
      { params: Promise.resolve({ id: String(candidate.client.id) }) },
    );
    expect(rebind.status).toBe(200);
    const rebindBody = await expectJson<{ id: number; userId: number | null; ownerUsername: string }>(rebind);
    expect(rebindBody.data).toMatchObject({
      id: candidate.client.id,
      userId: ownerId,
      scopes: ["runs:read"],
    });
    expect(rebindBody.data.ownerUsername).toContain("openapi_owner");

    const anonymous = await adminClientsGet(
      adminRequest("/api/admin/open-api/clients", ""),
    );
    expect(anonymous.status).toBe(401);
  }, 120_000);
});

describe("开放 API 鉴权、限流与权限范围", () => {
  it("校验密钥、权限范围、停用与未绑定账号", async () => {
    const missing = await runsGet(openRequest("/api/open/v1/runs", ""));
    expect(missing.status).toBe(401);
    expect((await expectJson<null>(missing)).code).toBe(401);

    const badFormat = await runsGet(openRequest("/api/open/v1/runs", "bad_key"));
    expect(badFormat.status).toBe(401);

    const invalid = await runsGet(openRequest("/api/open/v1/runs", "mj_live_invalid"));
    expect(invalid.status).toBe(401);

    const forbiddenWrite = await runsPost(
      openRequest("/api/open/v1/runs", readOnlySecret, {
        method: "POST",
        body: { skill_slug: skillSlug, inputs: {} },
      }),
    );
    expect(forbiddenWrite.status).toBe(403);
    expect((await expectJson<null>(forbiddenWrite)).message).toContain("runs:write");

    const forbiddenExport = await deliverableExportGet(
      openRequest(`/api/open/v1/deliverables/${ownerDeliverable1Id}/export`, readOnlySecret),
      { params: Promise.resolve({ id: String(ownerDeliverable1Id) }) },
    );
    expect(forbiddenExport.status).toBe(403);
    expect((await expectJson<null>(forbiddenExport)).message).toContain("deliverables:export");

    const disabled = await runsGet(openRequest("/api/open/v1/runs", disabledSecret));
    expect(disabled.status).toBe(403);

    const unbound = await runsGet(openRequest("/api/open/v1/runs", legacySecret));
    expect(unbound.status).toBe(403);
    expect((await expectJson<null>(unbound)).message).toContain("未绑定用户");

    const first = await runsGet(openRequest("/api/open/v1/runs?limit=1", limitedSecret));
    expect(first.status).toBe(200);
    const second = await runsGet(openRequest("/api/open/v1/runs?limit=1", limitedSecret));
    expect(second.status).toBe(429);
    expect((await expectJson<null>(second)).message).toContain("限流");
  }, 120_000);

  it("每个请求写入调用日志且不保存明文密钥", async () => {
    const response = await runsGet(openRequest("/api/open/v1/runs?limit=1", ownerSecret));
    expect(response.status).toBe(200);

    const logs = await db
      .select()
      .from(apiRequestLogs)
      .where(inArray(apiRequestLogs.clientId, [ownerClientId]));
    const matched = logs.find((log) => log.path === "/api/open/v1/runs" && log.statusCode === 200);
    expect(matched).toBeTruthy();
    expect(matched?.method).toBe("GET");

    const [client] = await db.select().from(apiClients).where(inArray(apiClients.id, [ownerClientId]));
    expect(client?.keyHash).not.toContain(ownerSecret);
    expect(client?.requestCount).toBeGreaterThan(0);
    expect(client?.lastUsedAt).toBeTruthy();
  }, 60_000);
});

describe("开放 API 创建 Run 与查询状态", () => {
  it("通过 Skill 创建 Run，幂等复用与冲突校验", async () => {
    const created = await runsPost(
      openRequest("/api/open/v1/runs", ownerSecret, {
        method: "POST",
        body: {
          skill_slug: skillSlug,
          inputs: { topic: "咖啡" },
          idempotency_key: `openapi-${ctx.suffix}-skill`,
        },
      }),
    );
    expect(created.status).toBe(200);
    const createdBody = await expectJson<{
      id: number;
      kind: string;
      status: string;
      idempotency_key: string;
      estimate_points: number;
      steps: Array<{ step_key: string; status: string }>;
      deliverables: unknown[];
    }>(created);
    expect(createdBody.code).toBe(0);
    expect(createdBody.data).toMatchObject({
      kind: "skill",
      status: "queued",
      idempotency_key: `openapi-${ctx.suffix}-skill`,
      steps: [expect.objectContaining({ step_key: "main", status: "pending" })],
      deliverables: [],
    });
    const createdRunId = createdBody.data.id;
    ctx.trackRunId(createdRunId);

    const replay = await runsPost(
      openRequest("/api/open/v1/runs", ownerSecret, {
        method: "POST",
        headers: { "Idempotency-Key": `openapi-${ctx.suffix}-skill` },
        body: { skillSlug, inputs: { topic: "咖啡" } },
      }),
    );
    expect(replay.status).toBe(200);
    const replayBody = await expectJson<{ id: number }>(replay);
    expect(replayBody.data.id).toBe(createdRunId);

    const conflict = await runsPost(
      openRequest("/api/open/v1/runs", ownerSecret, {
        method: "POST",
        body: {
          skill_slug: skillSlug,
          inputs: { topic: "茶饮" },
          idempotency_key: `openapi-${ctx.suffix}-skill`,
        },
      }),
    );
    expect(conflict.status).toBe(409);
    expect((await expectJson<null>(conflict)).message).toContain("幂等");

    const both = await runsPost(
      openRequest("/api/open/v1/runs", ownerSecret, {
        method: "POST",
        body: { skill_slug: skillSlug, scenario_slug: scenarioSlug, inputs: {} },
      }),
    );
    expect(both.status).toBe(400);

    const neither = await runsPost(
      openRequest("/api/open/v1/runs", ownerSecret, {
        method: "POST",
        body: { inputs: {} },
      }),
    );
    expect(neither.status).toBe(400);

    const badInputs = await runsPost(
      openRequest("/api/open/v1/runs", ownerSecret, {
        method: "POST",
        body: { skill_slug: skillSlug, inputs: ["x"] },
      }),
    );
    expect(badInputs.status).toBe(400);

    const badJson = await runsPost(
      openRequest("/api/open/v1/runs", ownerSecret, {
        method: "POST",
        body: "{bad",
      }),
    );
    expect(badJson.status).toBe(400);
  }, 120_000);

  it("通过场景创建 Run 并标记来源为 openapi", async () => {
    const created = await runsPost(
      openRequest("/api/open/v1/runs", ownerSecret, {
        method: "POST",
        body: {
          scenario_slug: scenarioSlug,
          inputs: {},
          idempotency_key: `openapi-${ctx.suffix}-scenario`,
        },
      }),
    );
    expect(created.status).toBe(200);
    const body = await expectJson<{
      id: number;
      kind: string;
      status: string;
      steps: Array<{ step_key: string }>;
    }>(created);
    expect(body.data).toMatchObject({ kind: "scenario", status: "queued" });
    expect(body.data.steps.map((step) => step.step_key)).toEqual(["root"]);
    ctx.trackRunId(body.data.id);

    const [row] = await db.select().from(runs).where(inArray(runs.id, [body.data.id]));
    const manifest = (row?.manifestSnapshot ?? {}) as Record<string, unknown>;
    expect(manifest.source).toBe("openapi");
  }, 120_000);

  it("列出与查看 Run，按账号隔离", async () => {
    const listResponse = await runsGet(
      openRequest("/api/open/v1/runs?limit=50", ownerSecret),
    );
    expect(listResponse.status).toBe(200);
    const listBody = await expectJson<{
      items: Array<{ id: number; userId?: number }>;
      total: number;
      limit: number;
      offset: number;
    }>(listResponse);
    const ids = listBody.data.items.map((item) => item.id);
    expect(ids).toEqual(expect.arrayContaining([ownerRun1Id, ownerRun2Id, batchRunId]));
    expect(ids).not.toContain(strangerRunId);
    expect(listBody.data.limit).toBe(50);
    expect(listBody.data.offset).toBe(0);

    const filtered = await runsGet(
      openRequest("/api/open/v1/runs?status=queued&limit=50", ownerSecret),
    );
    const filteredBody = await expectJson<{ items: Array<{ status: string }> }>(filtered);
    expect(filteredBody.data.items.length).toBeGreaterThanOrEqual(2);
    expect(filteredBody.data.items.every((item) => item.status === "queued")).toBe(true);

    const byScenario = await runsGet(
      openRequest("/api/open/v1/runs?kind=scenario&limit=50", ownerSecret),
    );
    const byScenarioBody = await expectJson<{ items: Array<{ kind: string }> }>(byScenario);
    expect(byScenarioBody.data.items.length).toBeGreaterThanOrEqual(1);
    expect(byScenarioBody.data.items.every((item) => item.kind === "scenario")).toBe(true);

    const byProduct = await runsGet(
      openRequest(`/api/open/v1/runs?product_id=${productAId}&limit=50`, ownerSecret),
    );
    const byProductBody = await expectJson<{ items: Array<{ id: number }> }>(byProduct);
    expect(byProductBody.data.items.map((item) => item.id)).toContain(ownerRun1Id);

    const paged = await runsGet(
      openRequest("/api/open/v1/runs?limit=1&offset=1", ownerSecret),
    );
    const pagedBody = await expectJson<{ items: unknown[]; total: number }>(paged);
    expect(pagedBody.data.items).toHaveLength(1);
    expect(pagedBody.data.total).toBeGreaterThanOrEqual(3);

    const invalidStatus = await runsGet(
      openRequest("/api/open/v1/runs?status=nope", ownerSecret),
    );
    expect(invalidStatus.status).toBe(400);

    const detailResponse = await runGet(
      openRequest(`/api/open/v1/runs/${ownerRun1Id}`, ownerSecret),
      { params: Promise.resolve({ id: String(ownerRun1Id) }) },
    );
    expect(detailResponse.status).toBe(200);
    const detailBody = await expectJson<{
      id: number;
      status: string;
      product_id: number;
      actual_cost: number;
      inputs: Record<string, unknown>;
      steps: unknown[];
      deliverables: Array<{ id: number; export_url: string; product_id: number }>;
    }>(detailResponse);
    expect(detailBody.data).toMatchObject({
      id: ownerRun1Id,
      status: "succeeded",
      product_id: productAId,
      actual_cost: 0.25,
      inputs: { topic: "咖啡" },
      steps: [],
    });
    expect(detailBody.data.deliverables).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: ownerDeliverable1Id,
          product_id: productAId,
          export_url: `/api/open/v1/deliverables/${ownerDeliverable1Id}/export`,
        }),
      ]),
    );

    const crossOwner = await runGet(
      openRequest(`/api/open/v1/runs/${ownerRun1Id}`, strangerSecret),
      { params: Promise.resolve({ id: String(ownerRun1Id) }) },
    );
    expect(crossOwner.status).toBe(404);

    const badId = await runGet(
      openRequest("/api/open/v1/runs/abc", ownerSecret),
      { params: Promise.resolve({ id: "abc" }) },
    );
    expect(badId.status).toBe(400);

    const strangerList = await runsGet(
      openRequest("/api/open/v1/runs?limit=50", strangerSecret),
    );
    const strangerListBody = await expectJson<{ items: Array<{ id: number }> }>(strangerList);
    const strangerIds = strangerListBody.data.items.map((item) => item.id);
    expect(strangerIds).toContain(strangerRunId);
    expect(strangerIds).not.toContain(ownerRun1Id);
  }, 120_000);
});

describe("开放 API 成品读取与导出", () => {
  it("成品列表与详情按账号隔离并支持筛选", async () => {
    const listResponse = await deliverablesGet(
      openRequest("/api/open/v1/deliverables?limit=50", ownerSecret),
    );
    expect(listResponse.status).toBe(200);
    const listBody = await expectJson<{
      items: Array<{ id: number; product_id: number; export_url: string }>;
      total: number;
    }>(listResponse);
    const ids = listBody.data.items.map((item) => item.id);
    expect(ids).toEqual(expect.arrayContaining([ownerDeliverable1Id, ownerDeliverable2Id]));
    expect(ids).not.toContain(strangerDeliverableId);
    expect(listBody.data.items.every((item) => typeof item.product_id === "number")).toBe(true);

    const byProduct = await deliverablesGet(
      openRequest(`/api/open/v1/deliverables?product_id=${productAId}`, ownerSecret),
    );
    const byProductBody = await expectJson<{ items: Array<{ id: number }> }>(byProduct);
    expect(byProductBody.data.items.map((item) => item.id)).toEqual([ownerDeliverable1Id]);

    const byType = await deliverablesGet(
      openRequest("/api/open/v1/deliverables?type=article", ownerSecret),
    );
    const byTypeBody = await expectJson<{ items: Array<{ id: number; type: string }> }>(byType);
    expect(byTypeBody.data.items.map((item) => item.id)).toEqual([ownerDeliverable2Id]);

    const byChannel = await deliverablesGet(
      openRequest("/api/open/v1/deliverables?channel=taobao_main&qa_status=passed&status=ready", ownerSecret),
    );
    const byChannelBody = await expectJson<{ items: Array<{ id: number }> }>(byChannel);
    expect(byChannelBody.data.items.map((item) => item.id)).toEqual([ownerDeliverable1Id]);

    const byRun = await deliverablesGet(
      openRequest(`/api/open/v1/deliverables?run_id=${ownerRun2Id}`, ownerSecret),
    );
    const byRunBody = await expectJson<{ items: Array<{ id: number }> }>(byRun);
    expect(byRunBody.data.items.map((item) => item.id)).toEqual([ownerDeliverable2Id]);

    const invalidType = await deliverablesGet(
      openRequest("/api/open/v1/deliverables?type=unknown", ownerSecret),
    );
    expect(invalidType.status).toBe(400);

    const invalidQa = await deliverablesGet(
      openRequest("/api/open/v1/deliverables?qa_status=unknown", ownerSecret),
    );
    expect(invalidQa.status).toBe(400);

    const detail = await deliverableGet(
      openRequest(`/api/open/v1/deliverables/${ownerDeliverable1Id}`, ownerSecret),
      { params: Promise.resolve({ id: String(ownerDeliverable1Id) }) },
    );
    expect(detail.status).toBe(200);
    const detailBody = await expectJson<{
      id: number;
      run_id: number;
      product_id: number;
      type: string;
      channel: string;
      qa_status: string;
      assets: Array<{ url: string }>;
      export_url: string;
    }>(detail);
    expect(detailBody.data).toMatchObject({
      id: ownerDeliverable1Id,
      run_id: ownerRun1Id,
      product_id: productAId,
      type: "image_set",
      channel: "taobao_main",
      qa_status: "passed",
      export_url: `/api/open/v1/deliverables/${ownerDeliverable1Id}/export`,
    });
    expect(detailBody.data.assets[0]?.url).toContain("/api/media/open-api-test/");

    const crossDetail = await deliverableGet(
      openRequest(`/api/open/v1/deliverables/${ownerDeliverable1Id}`, strangerSecret),
      { params: Promise.resolve({ id: String(ownerDeliverable1Id) }) },
    );
    expect(crossDetail.status).toBe(404);

    const missing = await deliverableGet(
      openRequest("/api/open/v1/deliverables/999999999", ownerSecret),
      { params: Promise.resolve({ id: "999999999" }) },
    );
    expect(missing.status).toBe(404);

    const strangerList = await deliverablesGet(
      openRequest("/api/open/v1/deliverables?limit=50", strangerSecret),
    );
    const strangerListBody = await expectJson<{ items: Array<{ id: number }> }>(strangerList);
    expect(strangerListBody.data.items.map((item) => item.id)).toEqual([strangerDeliverableId]);
  }, 120_000);

  it("导出单成品 ZIP 并拒绝跨账号访问", async () => {
    const response = await deliverableExportGet(
      openRequest(`/api/open/v1/deliverables/${ownerDeliverable1Id}/export`, ownerSecret),
      { params: Promise.resolve({ id: String(ownerDeliverable1Id) }) },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/zip");
    expect(response.headers.get("content-disposition")).toContain(`main-images-run${ownerRun1Id}.zip`);
    const buffer = Buffer.from(await response.arrayBuffer());
    const files = readZip(buffer);
    const names = files.map((file) => file.name);
    expect(names).toEqual(
      expect.arrayContaining(["manifest.json", "清单.csv", "版权与AI标识说明.md"]),
    );
    const imageNames = names.filter((name) => name.endsWith(".png"));
    expect(imageNames).toHaveLength(2);
    expect(imageNames.every((name) => name.includes("主图-"))).toBe(true);
    const manifest = JSON.parse(
      files.find((file) => file.name === "manifest.json")!.data.toString("utf8"),
    ) as { export_version: number; scope: string; items: Array<{ deliverable_id: number }> };
    expect(manifest).toMatchObject({ export_version: 1, scope: "single" });
    expect(manifest.items[0]?.deliverable_id).toBe(ownerDeliverable1Id);

    const cross = await deliverableExportGet(
      openRequest(`/api/open/v1/deliverables/${ownerDeliverable1Id}/export`, strangerSecret),
      { params: Promise.resolve({ id: String(ownerDeliverable1Id) }) },
    );
    expect(cross.status).toBe(404);
    expect(cross.headers.get("content-type")).toContain("application/json");
    expect((await expectJson<null>(cross)).code).toBe(404);
  }, 120_000);

  it("按 Run 导出单成品包与批量整包", async () => {
    const single = await runExportGet(
      openRequest(`/api/open/v1/runs/${ownerRun1Id}/export`, ownerSecret),
      { params: Promise.resolve({ id: String(ownerRun1Id) }) },
    );
    expect(single.status).toBe(200);
    expect(single.headers.get("content-type")).toBe("application/zip");
    expect(single.headers.get("content-disposition")).toContain(`main-images-run${ownerRun1Id}.zip`);

    const batch = await runExportGet(
      openRequest(`/api/open/v1/runs/${batchRunId}/export`, ownerSecret),
      { params: Promise.resolve({ id: String(batchRunId) }) },
    );
    expect(batch.status).toBe(200);
    expect(batch.headers.get("content-disposition")).toContain(`batch-run${batchRunId}.zip`);
    const files = readZip(Buffer.from(await batch.arrayBuffer()));
    const names = files.map((file) => file.name);
    expect(names).toEqual(expect.arrayContaining(["manifest.json", "清单.csv", "版权与AI标识说明.md"]));
    const image = names.find((name) => name.endsWith(".png"));
    expect(image).toBeTruthy();
    expect(image).toContain("/");
    const manifest = JSON.parse(
      files.find((file) => file.name === "manifest.json")!.data.toString("utf8"),
    ) as { scope: string; batch: { run_id: number; recipe: string } };
    expect(manifest).toMatchObject({ scope: "batch", batch: { run_id: batchRunId, recipe: "main_images" } });

    const crossBatch = await runExportGet(
      openRequest(`/api/open/v1/runs/${batchRunId}/export`, strangerSecret),
      { params: Promise.resolve({ id: String(batchRunId) }) },
    );
    expect(crossBatch.status).toBe(404);

    const queuedCreate = await runsPost(
      openRequest("/api/open/v1/runs", ownerSecret, {
        method: "POST",
        body: { skill_slug: skillSlug, inputs: { topic: "无成品" } },
      }),
    );
    const queuedBody = await expectJson<{ id: number }>(queuedCreate);
    expect(queuedCreate.status).toBe(200);
    ctx.trackRunId(queuedBody.data.id);
    const emptyExport = await runExportGet(
      openRequest(`/api/open/v1/runs/${queuedBody.data.id}/export`, ownerSecret),
      { params: Promise.resolve({ id: String(queuedBody.data.id) }) },
    );
    expect(emptyExport.status).toBe(404);
    expect((await expectJson<null>(emptyExport)).message).toContain("还没有可导出的成品");
  }, 120_000);
});
