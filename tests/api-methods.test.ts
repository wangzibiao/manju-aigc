import { desc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DELETE as adminMethodDelete,
  GET as adminMethodsGet,
  PATCH as adminMethodPatch,
  POST as adminMethodPost,
} from "@/app/api/admin/api-methods/route";
import { PUT as adminMethodSave } from "@/app/api/admin/api-methods/save/route";
import { POST as adminMethodsSyncPost } from "@/app/api/admin/api-methods/sync/route";
import { GET as adminLogsGet } from "@/app/api/admin/open-api/logs/route";
import { GET as openMethodsGet } from "@/app/api/open/ai/methods/route";
import { POST as openTasksPost } from "@/app/api/open/ai/tasks/route";
import { GET as openTaskGet } from "@/app/api/open/ai/tasks/[id]/route";
import {
  AiError,
  analyzeImageWithVision,
  analyzeVideoFrame,
  chatCompletion,
  parseShareLink,
  transcribeAudioDetailed,
} from "@/server/ai";
import { getApiObservabilityStats } from "@/server/api-methods/observability";
import { syncApiMethodCatalog } from "@/server/api-methods/store";
import { loginAdmin } from "@/server/admin-auth";
import { db } from "@/server/db";
import {
  apiClients,
  apiConfigs,
  apiMethodConfigs,
  apiMethods,
  apiRateLimitEvents,
  apiRequestLogs,
  aiTasks,
  auditLogs,
  modelCalls,
  pointLogs,
  users,
} from "@/server/db/schema";
import { deleteApiConfig, listApiConfigs, saveApiConfig } from "@/server/manage-content";
import { createApiClient } from "@/server/open-api";
import { submitGenerate } from "@/server/providers";
import { storeSpeech, synthesizeSpeech } from "@/server/tts";

import { TestContext, adminRequest } from "./helpers";

const ctx = new TestContext();

vi.mock("@/server/providers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/providers")>();
  return {
    ...actual,
    submitGenerate: vi.fn(async () => ({
      status: "succeeded" as const,
      providerTaskId: "",
      progress: 100 as const,
      assets: [
        {
          url: "https://mock.local/out.jpg",
          mime: "image/jpeg",
          file_name: "out.jpg",
        },
      ],
      message: "mock ok",
    })),
  };
});

vi.mock("@/server/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/ai")>();
  return {
    ...actual,
    chatCompletion: vi.fn(),
    parseShareLink: vi.fn(),
    analyzeImageWithVision: vi.fn(),
    analyzeVideoFrame: vi.fn(),
    transcribeAudioDetailed: vi.fn(),
  };
});

vi.mock("@/server/tts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/tts")>();
  return {
    ...actual,
    synthesizeSpeech: vi.fn(),
    storeSpeech: vi.fn(),
  };
});

type Envelope<T> = { code: number; message: string; data: T };

type ConfigSummary = {
  id: number;
  name: string;
  provider: string;
  model: string;
  scene: string;
  status: number;
  enabled: boolean;
  hasEndpoint: boolean;
  compatible: boolean;
};

type MethodItem = {
  id: number;
  key: string;
  name: string;
  description: string;
  type: string;
  capability: string;
  provider: string;
  apiConfigId: number | null;
  apiConfig: ConfigSummary | null;
  availability: { ok: boolean; mode: "routes" | "bound" | "legacy"; message: string };
  routes: {
    id: number;
    configId: number;
    priority: number;
    weight: number;
    enabled: boolean;
    available: boolean;
    message: string;
    config: ConfigSummary | null;
  }[];
  stats?: {
    requests: number;
    successRate: number | null;
    avgLatencyMs: number | null;
    taskCount: number;
    pointsConsumed: number;
    upstreamCost: number;
  };
  syncSource: string;
  billingMode: string;
  point: number;
  unit: string;
  qps: number;
  status: number;
  enabled: boolean;
  requestSchema: Record<string, unknown>;
  responseSchema: Record<string, unknown>;
};

type ConfigOption = {
  id: number;
  name: string;
  provider: string;
  model: string;
  scene: string;
  status: number;
  enabled: boolean;
  hasEndpoint: boolean;
  priority: number;
};

type PublicMethod = {
  req_key: string;
  name: string;
  type: string;
  billing_mode: string;
  point: number;
  unit: string;
  qps: number;
  request_schema: Record<string, unknown>;
  response_schema: Record<string, unknown>;
};

type TaskResult = {
  task_id: number;
  req_key: string;
  state: string;
  assets: { url: string }[];
  points_charged: number;
  points_refunded: number;
};

let superToken = "";
let operatorToken = "";
let superAdminId = 0;
let operatorAdminId = 0;
let ownerId = 0;
let strangerId = 0;
let ownerKey = "";
let strangerKey = "";
let noScopeKey = "";
let imageProvider = "";
let videoProvider = "";
let imageConfigId = 0;
let videoConfigId = 0;

const clientIds: number[] = [];
const extraConfigIds: number[] = [];
const originalMethodRows: (typeof apiMethods.$inferSelect)[] = [];
const originalRouteRows: (typeof apiMethodConfigs.$inferSelect)[] = [];
const baseline = new Map<string, typeof apiMethods.$inferSelect>();

async function restoreRoutesForMethod(methodId: number): Promise<void> {
  await db.delete(apiMethodConfigs).where(eq(apiMethodConfigs.methodId, methodId));
  const original = originalRouteRows.filter((route) => route.methodId === methodId);
  if (original.length) {
    await db.insert(apiMethodConfigs).values(original);
  }
}

function openRequest(
  path: string,
  key: string,
  options: { method?: string; body?: unknown } = {},
): Request {
  const headers: Record<string, string> = {
    Accept: "application/json",
    Authorization: `Bearer ${key}`,
  };
  let payload: string | undefined;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(options.body);
  }
  return new Request(`http://local${path}`, {
    method: options.method ?? "GET",
    headers,
    body: payload,
  });
}

async function expectJson<T>(response: Response): Promise<Envelope<T>> {
  return (await response.json()) as Envelope<T>;
}

async function resetMethod(key: string): Promise<void> {
  const row = baseline.get(key);
  if (!row) return;
  await db
    .update(apiMethods)
    .set({
      name: row.name,
      category: row.category,
      description: row.description,
      type: row.type,
      capability: row.capability,
      provider: row.provider,
      apiConfigId: row.apiConfigId ?? null,
      billingMode: row.billingMode,
      point: row.point,
      unit: row.unit,
      priceTiers: row.priceTiers,
      priceRules: row.priceRules,
      dynamicRules: row.dynamicRules,
      qps: row.qps,
      status: row.status,
      sort: row.sort,
      requestSchema: row.requestSchema,
      responseSchema: row.responseSchema,
      content: row.content,
      updateTime: new Date(),
    })
    .where(eq(apiMethods.id, row.id));
  const tempConfigId =
    key === "image_generate" ? imageConfigId : key === "video_generate" ? videoConfigId : 0;
  if (tempConfigId) {
    // 生产库可能已存在用户配置的路由，测试基线需与临时绑定保持一致，避免旧路由抢占
    await db.delete(apiMethodConfigs).where(eq(apiMethodConfigs.methodId, row.id));
    await db.insert(apiMethodConfigs).values({
      methodId: row.id,
      configId: tempConfigId,
      priority: 0,
      weight: 100,
      status: 1,
      updateTime: new Date(),
    });
    return;
  }
  await restoreRoutesForMethod(row.id);
}

async function methodByKey(key: string) {
  const [row] = await db.select().from(apiMethods).where(eq(apiMethods.key, key)).limit(1);
  return row;
}

async function ownerPoints(): Promise<number> {
  const [row] = await db
    .select({ points: users.points })
    .from(users)
    .where(eq(users.id, ownerId))
    .limit(1);
  return row?.points ?? 0;
}

async function createTempConfig(
  overrides: Partial<typeof apiConfigs.$inferInsert> = {},
): Promise<typeof apiConfigs.$inferSelect> {
  const [row] = await db
    .insert(apiConfigs)
    .values({
      name: ctx.name("tmp_cfg"),
      provider: ctx.name("prov_tmp"),
      baseUrl: "https://mock.local",
      apiKey: "mock-key",
      model: "mock-model",
      status: 1,
      config: { scene: "image_generate", priority: 0 },
      ...overrides,
    })
    .returning();
  if (!row) throw new Error("创建临时接口配置失败");
  extraConfigIds.push(row.id);
  return row;
}

function configInput(patch: Record<string, unknown> = {}) {
  return {
    name: "guard_input",
    provider: imageProvider,
    endpoint: "https://mock.local",
    api_key: "mock-key",
    model: "mock-image",
    status: 1,
    scene: "image_generate",
    priority: -100,
    extra: "",
    protocol: "",
    params: "",
    workspace_id: "",
    ...patch,
  };
}

beforeAll(async () => {
  originalMethodRows.push(...(await db.select().from(apiMethods)));
  originalRouteRows.push(...(await db.select().from(apiMethodConfigs)));
  const superAdmin = await ctx.createAdmin("super_admin");
  const operator = await ctx.createAdmin("operator");
  superAdminId = superAdmin.row.id;
  operatorAdminId = operator.row.id;
  superToken = (await loginAdmin({ username: superAdmin.username, password: superAdmin.password })).token;
  operatorToken = (await loginAdmin({ username: operator.username, password: operator.password })).token;

  await syncApiMethodCatalog();

  const owner = await ctx.createUser("ai_owner");
  const stranger = await ctx.createUser("ai_stranger");
  ownerId = owner.id;
  strangerId = stranger.id;
  await db.update(users).set({ points: 100 }).where(inArray(users.id, [ownerId, strangerId]));

  const ownerClient = await createApiClient({
    name: ctx.name("ai_owner_client"),
    userId: ownerId,
    scopes: ["ai:invoke"],
    rateLimitPerMin: 600,
    remark: "api methods test",
    createdBy: "zz_test",
  });
  const strangerClient = await createApiClient({
    name: ctx.name("ai_stranger_client"),
    userId: strangerId,
    scopes: ["ai:invoke"],
    rateLimitPerMin: 600,
    remark: "api methods test",
    createdBy: "zz_test",
  });
  const noScopeClient = await createApiClient({
    name: ctx.name("ai_noscope_client"),
    userId: ownerId,
    scopes: ["events:read"],
    rateLimitPerMin: 600,
    remark: "api methods test",
    createdBy: "zz_test",
  });
  ownerKey = ownerClient.secret;
  strangerKey = strangerClient.secret;
  noScopeKey = noScopeClient.secret;
  clientIds.push(ownerClient.client.id, strangerClient.client.id, noScopeClient.client.id);

  imageProvider = ctx.name("prov_img");
  videoProvider = ctx.name("prov_vid");
  const [imageConfig] = await db
    .insert(apiConfigs)
    .values({
      name: ctx.name("img_cfg"),
      provider: imageProvider,
      baseUrl: "https://mock.local",
      apiKey: "mock-key",
      model: "mock-image",
      status: 1,
      config: { scene: "image_generate", priority: -100 },
    })
    .returning();
  const [videoConfig] = await db
    .insert(apiConfigs)
    .values({
      name: ctx.name("vid_cfg"),
      provider: videoProvider,
      baseUrl: "https://mock.local",
      apiKey: "mock-key",
      model: "mock-video",
      status: 1,
      config: { scene: "video_generate", priority: -100 },
    })
    .returning();
  if (!imageConfig || !videoConfig) throw new Error("创建测试渠道配置失败");
  imageConfigId = imageConfig.id;
  videoConfigId = videoConfig.id;

  await db
    .update(apiMethods)
    .set({
      provider: imageProvider,
      apiConfigId: imageConfigId,
      point: 8,
      billingMode: "per_call",
      unit: "次",
      qps: 0,
      status: 1,
      updateTime: new Date(),
    })
    .where(eq(apiMethods.key, "image_generate"));
  await db
    .update(apiMethods)
    .set({
      provider: videoProvider,
      apiConfigId: videoConfigId,
      point: 60,
      billingMode: "per_call",
      unit: "次",
      qps: 0,
      status: 1,
      updateTime: new Date(),
    })
    .where(eq(apiMethods.key, "video_generate"));

  const rows = await db.select().from(apiMethods);
  for (const row of rows) baseline.set(row.key, row);
}, 120_000);

beforeEach(async () => {
  vi.mocked(submitGenerate).mockReset();
  vi.mocked(submitGenerate).mockResolvedValue({
    status: "succeeded",
    providerTaskId: "",
    progress: 100,
    assets: [
      {
        url: "https://mock.local/out.jpg",
        mime: "image/jpeg",
        file_name: "out.jpg",
      },
    ],
    message: "mock ok",
  });
  vi.mocked(chatCompletion).mockReset();
  vi.mocked(chatCompletion).mockResolvedValue("mock copy text");
  vi.mocked(parseShareLink).mockReset();
  vi.mocked(parseShareLink).mockResolvedValue({
    type: "video",
    title: "Mock 链接标题",
    desc: "mock desc",
    author: "mock author",
    cover: "https://mock.local/cover.jpg",
    url: "https://mock.local/video.mp4",
    quality: "hd",
    duration: 15,
    images: [],
  });
  vi.mocked(analyzeImageWithVision).mockReset();
  vi.mocked(analyzeImageWithVision).mockResolvedValue({
    raw: '{"主体":"杯子"}',
    data: { 主体: "杯子" },
  });
  vi.mocked(analyzeVideoFrame).mockReset();
  vi.mocked(analyzeVideoFrame).mockResolvedValue({
    raw: '{"visual":"mock frame"}',
    data: { visual: "mock frame" },
  });
  vi.mocked(transcribeAudioDetailed).mockReset();
  vi.mocked(transcribeAudioDetailed).mockResolvedValue({
    text: "mock transcript",
    segments: [{ text: "mock transcript", start_sec: 0, end_sec: 1.2 }],
    timestamped: true,
  });
  vi.mocked(synthesizeSpeech).mockReset();
  vi.mocked(synthesizeSpeech).mockResolvedValue({
    buffer: new Uint8Array([1, 2, 3]),
    mime: "audio/mpeg",
    voice: "alloy",
  });
  vi.mocked(storeSpeech).mockReset();
  vi.mocked(storeSpeech).mockResolvedValue("/api/media/mock-speech.mp3");
  await db.update(users).set({ points: 100 }).where(inArray(users.id, [ownerId, strangerId]));
  await resetMethod("image_generate");
  await resetMethod("video_generate");
  await resetMethod("copy_generate");
  await resetMethod("link_parse");
  await resetMethod("vision_analyze");
  await resetMethod("asr_transcribe");
  await resetMethod("tts_generate");
});

afterAll(async () => {
  await resetMethod("image_generate");
  await resetMethod("video_generate");
  await resetMethod("copy_generate");
  await resetMethod("link_parse");
  await resetMethod("vision_analyze");
  await resetMethod("asr_transcribe");
  await resetMethod("tts_generate");
  const current = await db.select().from(apiMethods);
  const originalIds = new Set(originalMethodRows.map((row) => row.id));
  for (const row of current) {
    if (!originalIds.has(row.id)) {
      await db.delete(apiMethods).where(eq(apiMethods.id, row.id));
    }
  }
  for (const row of originalMethodRows) {
    await restoreRoutesForMethod(row.id);
    await db
      .update(apiMethods)
      .set({
        name: row.name,
        category: row.category,
        description: row.description,
        type: row.type,
        capability: row.capability,
        provider: row.provider,
        apiConfigId: row.apiConfigId ?? null,
        billingMode: row.billingMode,
        point: row.point,
        unit: row.unit,
        priceTiers: row.priceTiers,
        priceRules: row.priceRules,
        dynamicRules: row.dynamicRules,
        qps: row.qps,
        status: row.status,
        sort: row.sort,
        requestSchema: row.requestSchema,
        responseSchema: row.responseSchema,
        content: row.content,
        syncSource: row.syncSource,
        updateTime: row.updateTime,
      })
      .where(eq(apiMethods.id, row.id));
  }
  if (extraConfigIds.length) {
    await db.delete(apiConfigs).where(inArray(apiConfigs.id, extraConfigIds));
  }
  if (clientIds.length) {
    await db.delete(apiRequestLogs).where(inArray(apiRequestLogs.clientId, clientIds));
    for (const clientId of clientIds) {
      await db.delete(apiRateLimitEvents).where(eq(apiRateLimitEvents.bucketKey, `client:${clientId}`));
      const qpsRows = await db
        .select({ id: apiRateLimitEvents.id, bucketKey: apiRateLimitEvents.bucketKey })
        .from(apiRateLimitEvents);
      const stale = qpsRows.filter((row) => row.bucketKey.startsWith(`qps:${clientId}:`));
      if (stale.length) {
        await db
          .delete(apiRateLimitEvents)
          .where(inArray(apiRateLimitEvents.id, stale.map((row) => row.id)));
      }
    }
    await db.delete(apiClients).where(inArray(apiClients.id, clientIds));
  }
  if (imageConfigId) await db.delete(apiConfigs).where(eq(apiConfigs.id, imageConfigId));
  if (videoConfigId) await db.delete(apiConfigs).where(eq(apiConfigs.id, videoConfigId));
  await db.delete(modelCalls).where(inArray(modelCalls.userId, [ownerId, strangerId]));
  await db
    .delete(auditLogs)
    .where(inArray(auditLogs.adminId, [String(superAdminId), String(operatorAdminId)]));
  await ctx.cleanup();
});

describe("接口方法管理", () => {
  it("目录同步幂等且不覆盖后台改过的点数、计费方式、QPS、接口配置绑定与启停", async () => {
    const first = await expectJson<{ created: number; updated: number; total: number }>(
      await adminMethodsSyncPost(
        adminRequest("/api/admin/api-methods/sync", superToken, { method: "POST", body: {} }),
      ),
    );
    expect(first.code).toBe(0);
    expect(first.data.total).toBe(7);
    expect(first.data.created).toBe(0);
    expect(first.data.updated).toBe(0);

    const image = await methodByKey("image_generate");
    expect(image).toBeTruthy();

    const patched = await expectJson<MethodItem>(
      await adminMethodPatch(
        adminRequest("/api/admin/api-methods", superToken, {
          method: "PATCH",
          body: {
            id: image!.id,
            point: 37,
            billingMode: "per_second",
            unit: "秒",
            qps: 2,
            apiConfigId: imageConfigId,
            enabled: false,
          },
        }),
      ),
    );
    expect(patched.code).toBe(0);
    expect(patched.data.point).toBe(37);
    expect(patched.data.billingMode).toBe("per_second");
    expect(patched.data.unit).toBe("秒");
    expect(patched.data.qps).toBe(2);
    expect(patched.data.apiConfigId).toBe(imageConfigId);
    expect(patched.data.apiConfig?.id).toBe(imageConfigId);
    expect(patched.data.provider).toBe(imageProvider);
    expect(patched.data.availability.ok).toBe(true);
    expect(patched.data.availability.mode).toBe("bound");
    expect(patched.data.enabled).toBe(false);

    const second = await expectJson<{ created: number; updated: number; total: number }>(
      await adminMethodsSyncPost(
        adminRequest("/api/admin/api-methods/sync", superToken, { method: "POST", body: {} }),
      ),
    );
    expect(second.code).toBe(0);
    expect(second.data.updated).toBe(0);

    const list = await expectJson<{ items: MethodItem[]; configOptions: ConfigOption[] }>(
      await adminMethodsGet(adminRequest("/api/admin/api-methods", superToken)),
    );
    const after = list.data.items.find((item) => item.key === "image_generate");
    expect(after?.point).toBe(37);
    expect(after?.billingMode).toBe("per_second");
    expect(after?.unit).toBe("秒");
    expect(after?.qps).toBe(2);
    expect(after?.apiConfigId).toBe(imageConfigId);
    expect(after?.provider).toBe(imageProvider);
    expect(after?.enabled).toBe(false);
    const option = list.data.configOptions.find((item) => item.id === imageConfigId);
    expect(option).toMatchObject({
      id: imageConfigId,
      provider: imageProvider,
      model: "mock-image",
      scene: "image_generate",
      enabled: true,
      hasEndpoint: true,
    });
    expect(option && "api_key" in option).toBe(false);
    expect(option && "apiKey" in option).toBe(false);
    expect(option && "endpoint" in option).toBe(false);

    const audit = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, "openapi.method.update"))
      .orderBy(desc(auditLogs.id))
      .limit(1);
    expect(audit[0]?.targetId).toBe("image_generate");
    expect((audit[0]?.after as { point?: number; apiConfigId?: number } | null)?.point).toBe(37);
    expect((audit[0]?.after as { apiConfigId?: number } | null)?.apiConfigId).toBe(imageConfigId);

    const forbidden = await expectJson<unknown>(
      await adminMethodPatch(
        adminRequest("/api/admin/api-methods", operatorToken, {
          method: "PATCH",
          body: { id: image!.id, point: 1 },
        }),
      ),
    );
    expect(forbidden.code).toBe(403);
  });

  it("启用接口方法必须绑定存在、启用、有地址且场景匹配的接口配置", async () => {
    const image = await methodByKey("image_generate");

    const disabled = await expectJson<MethodItem>(
      await adminMethodPatch(
        adminRequest("/api/admin/api-methods", superToken, {
          method: "PATCH",
          body: { id: image!.id, enabled: false },
        }),
      ),
    );
    expect(disabled.code).toBe(0);

    const unbound = await expectJson<MethodItem>(
      await adminMethodPatch(
        adminRequest("/api/admin/api-methods", superToken, {
          method: "PATCH",
          body: { id: image!.id, apiConfigId: null },
        }),
      ),
    );
    expect(unbound.code).toBe(0);
    expect(unbound.data.apiConfigId).toBeNull();
    expect(unbound.data.availability.mode).toBe("legacy");

    const enableWithoutBinding = await expectJson<unknown>(
      await adminMethodPatch(
        adminRequest("/api/admin/api-methods", superToken, {
          method: "PATCH",
          body: { id: image!.id, enabled: true },
        }),
      ),
    );
    expect(enableWithoutBinding.code).toBe(400);
    expect(enableWithoutBinding.message).toContain("绑定");

    const mismatched = await expectJson<unknown>(
      await adminMethodPatch(
        adminRequest("/api/admin/api-methods", superToken, {
          method: "PATCH",
          body: { id: image!.id, enabled: true, apiConfigId: videoConfigId },
        }),
      ),
    );
    expect(mismatched.code).toBe(400);
    expect(mismatched.message).toContain("场景");

    const disabledConfig = await createTempConfig({
      name: ctx.name("img_off"),
      status: 0,
      config: { scene: "image_generate", priority: -90 },
    });
    const bindDisabled = await expectJson<unknown>(
      await adminMethodPatch(
        adminRequest("/api/admin/api-methods", superToken, {
          method: "PATCH",
          body: { id: image!.id, enabled: true, apiConfigId: disabledConfig.id },
        }),
      ),
    );
    expect(bindDisabled.code).toBe(400);
    expect(bindDisabled.message).toContain("已停用");

    const emptyEndpoint = await createTempConfig({
      name: ctx.name("img_nourl"),
      baseUrl: "",
      config: { scene: "image_generate", priority: -90 },
    });
    const bindEmpty = await expectJson<unknown>(
      await adminMethodPatch(
        adminRequest("/api/admin/api-methods", superToken, {
          method: "PATCH",
          body: { id: image!.id, enabled: true, apiConfigId: emptyEndpoint.id },
        }),
      ),
    );
    expect(bindEmpty.code).toBe(400);
    expect(bindEmpty.message).toContain("接口地址");

    const missing = await expectJson<unknown>(
      await adminMethodPatch(
        adminRequest("/api/admin/api-methods", superToken, {
          method: "PATCH",
          body: { id: image!.id, apiConfigId: 2_000_000_000 },
        }),
      ),
    );
    expect(missing.code).toBe(400);
    expect(missing.message).toContain("不存在");

    const stillDisabled = await methodByKey("image_generate");
    expect(stillDisabled?.status).toBe(0);
    expect(stillDisabled?.apiConfigId).toBeNull();

    const bound = await expectJson<MethodItem>(
      await adminMethodPatch(
        adminRequest("/api/admin/api-methods", superToken, {
          method: "PATCH",
          body: { id: image!.id, apiConfigId: imageConfigId },
        }),
      ),
    );
    expect(bound.code).toBe(0);
    expect(bound.data.apiConfigId).toBe(imageConfigId);
    expect(bound.data.availability.ok).toBe(true);

    const enabled = await expectJson<MethodItem>(
      await adminMethodPatch(
        adminRequest("/api/admin/api-methods", superToken, {
          method: "PATCH",
          body: { id: image!.id, enabled: true },
        }),
      ),
    );
    expect(enabled.code).toBe(0);
    expect(enabled.data.enabled).toBe(true);
  });

  it("绑定后调用严格走绑定配置，渠道停用时明确报错且不扣费", async () => {
    const decoy = await createTempConfig({
      name: ctx.name("img_decoy"),
      provider: ctx.name("prov_decoy"),
      model: "mock-decoy",
      config: { scene: "image_generate", priority: -500 },
    });
    const target = await createTempConfig({
      name: ctx.name("img_target"),
      provider: ctx.name("prov_target"),
      model: "mock-target",
      config: { scene: "image_generate", priority: -200 },
    });
    const image = await methodByKey("image_generate");
    const patched = await expectJson<MethodItem>(
      await adminMethodPatch(
        adminRequest("/api/admin/api-methods", superToken, {
          method: "PATCH",
          body: {
            id: image!.id,
            point: 8,
            billingMode: "per_call",
            unit: "次",
            qps: 0,
            apiConfigId: target.id,
            enabled: true,
          },
        }),
      ),
    );
    expect(patched.code).toBe(0);
    expect(patched.data.apiConfigId).toBe(target.id);
    expect(patched.data.provider).toBe(target.provider);

    const created = await expectJson<TaskResult>(
      await openTasksPost(
        openRequest("/api/open/ai/tasks", ownerKey, {
          method: "POST",
          body: { req_key: "image_generate", data: { prompt: "严格走绑定渠道" } },
        }),
      ),
    );
    expect(created.code).toBe(0);
    expect(created.data.state).toBe("succeeded");
    expect(await ownerPoints()).toBe(92);

    const [taskRow] = await db
      .select()
      .from(aiTasks)
      .where(eq(aiTasks.id, created.data.task_id))
      .limit(1);
    expect(taskRow?.apiConfigId).toBe(target.id);
    expect(taskRow?.provider).toBe(target.provider);
    expect(taskRow?.model).toBe("mock-target");
    expect(taskRow?.provider).not.toBe(decoy.provider);

    await db.update(apiConfigs).set({ status: 0 }).where(eq(apiConfigs.id, target.id));

    const adminList = await expectJson<{ items: MethodItem[]; configOptions: ConfigOption[] }>(
      await adminMethodsGet(adminRequest("/api/admin/api-methods", superToken)),
    );
    const listed = adminList.data.items.find((item) => item.key === "image_generate");
    expect(listed?.availability.ok).toBe(false);
    expect(listed?.availability.message).toContain("已停用");
    expect(listed?.apiConfig?.enabled).toBe(false);
    expect(adminList.data.configOptions.find((item) => item.id === target.id)?.enabled).toBe(false);

    const blocked = await expectJson<unknown>(
      await openTasksPost(
        openRequest("/api/open/ai/tasks", ownerKey, {
          method: "POST",
          body: { req_key: "image_generate", data: { prompt: "渠道停用后不应扣费" } },
        }),
      ),
    );
    expect(blocked.code).toBe(503);
    expect(blocked.message).toContain("已停用");
    expect(await ownerPoints()).toBe(92);
  });

  it("未绑定存量方法仍按旧规则解析，并在后台标记为旧规则", async () => {
    const image = await methodByKey("image_generate");
    await db.delete(apiMethodConfigs).where(eq(apiMethodConfigs.methodId, image!.id));
    await db
      .update(apiMethods)
      .set({ apiConfigId: null, provider: imageProvider, status: 1 })
      .where(eq(apiMethods.id, image!.id));

    const listed = await expectJson<{ items: MethodItem[] }>(
      await adminMethodsGet(adminRequest("/api/admin/api-methods", superToken)),
    );
    const item = listed.data.items.find((entry) => entry.key === "image_generate");
    expect(item?.apiConfigId).toBeNull();
    expect(item?.availability.mode).toBe("legacy");
    expect(item?.availability.ok).toBe(true);

    const created = await expectJson<TaskResult>(
      await openTasksPost(
        openRequest("/api/open/ai/tasks", ownerKey, {
          method: "POST",
          body: { req_key: "image_generate", data: { prompt: "旧规则调用" } },
        }),
      ),
    );
    expect(created.code).toBe(0);
    expect(created.data.state).toBe("succeeded");
    const [taskRow] = await db
      .select()
      .from(aiTasks)
      .where(eq(aiTasks.id, created.data.task_id))
      .limit(1);
    expect(taskRow?.apiConfigId).toBe(imageConfigId);
  });

  it("接口配置页展示反向引用，并在启用方法引用时阻止停用、清空地址与删除", async () => {
    const configs = await listApiConfigs();
    const imageConfig = configs.find((item) => item.id === imageConfigId);
    expect(
      imageConfig?.used_by_methods?.some(
        (method) => method.key === "image_generate" && method.enabled,
      ),
    ).toBe(true);

    await expect(saveApiConfig(configInput({ status: 0 }), imageConfigId)).rejects.toThrow(
      /正被启用的接口方法引用/,
    );
    await expect(saveApiConfig(configInput({ endpoint: "" }), imageConfigId)).rejects.toThrow(
      /接口地址不能为空/,
    );
    await expect(
      saveApiConfig(configInput({ scene: "video_generate" }), imageConfigId),
    ).rejects.toThrow(/类型不匹配/);
    await expect(deleteApiConfig(imageConfigId)).rejects.toThrow(/正被启用的接口方法引用/);

    const [stillThere] = await db
      .select()
      .from(apiConfigs)
      .where(eq(apiConfigs.id, imageConfigId))
      .limit(1);
    expect(stillThere?.status).toBe(1);
    expect(stillThere?.baseUrl).toBe("https://mock.local");
    expect((stillThere?.config as { scene?: string }).scene).toBe("image_generate");

    const temp = await createTempConfig({ config: { scene: "image_generate", priority: -80 } });
    const image = await methodByKey("image_generate");
    await adminMethodPatch(
      adminRequest("/api/admin/api-methods", superToken, {
        method: "PATCH",
        body: { id: image!.id, enabled: false },
      }),
    );
    await adminMethodPatch(
      adminRequest("/api/admin/api-methods", superToken, {
        method: "PATCH",
        body: { id: image!.id, apiConfigId: temp.id },
      }),
    );
    const removed = await deleteApiConfig(temp.id);
    expect(removed.id).toBe(temp.id);
    const afterDelete = await methodByKey("image_generate");
    expect(afterDelete?.apiConfigId).toBeNull();
  });

  it("ai:invoke 权限必须绑定用户，getMethod 仅返回启用方法", async () => {
    await expect(
      createApiClient({
        name: ctx.name("unbound_ai"),
        scopes: ["ai:invoke"],
        rateLimitPerMin: 60,
        remark: "",
        createdBy: "zz_test",
      }),
    ).rejects.toThrow(/绑定用户/);

    const denied = await expectJson<unknown>(
      await openMethodsGet(openRequest("/api/open/ai/methods", noScopeKey)),
    );
    expect(denied.code).toBe(403);

    const listed = await expectJson<{ items: PublicMethod[] }>(
      await openMethodsGet(openRequest("/api/open/ai/methods", ownerKey)),
    );
    expect(listed.code).toBe(0);
    const keys = listed.data.items.map((item) => item.req_key);
    expect(keys).toContain("image_generate");
    expect(keys).toContain("video_generate");
    expect(listed.data.items[0]?.request_schema).toBeTruthy();
    expect(listed.data.items[0]?.response_schema).toBeTruthy();

    const single = await expectJson<{ items: PublicMethod[] }>(
      await openMethodsGet(openRequest("/api/open/ai/methods?req_key=image_generate", ownerKey)),
    );
    expect(single.data.items).toHaveLength(1);
    expect(single.data.items[0]?.req_key).toBe("image_generate");

    const image = await methodByKey("image_generate");
    await adminMethodPatch(
      adminRequest("/api/admin/api-methods", superToken, {
        method: "PATCH",
        body: { id: image!.id, enabled: false },
      }),
    );
    const hidden = await expectJson<unknown>(
      await openMethodsGet(openRequest("/api/open/ai/methods?req_key=image_generate", ownerKey)),
    );
    expect(hidden.code).toBe(404);
  });

  it("createTask 图片生成成功扣点，幂等键不重复扣费，queryTask 按账号隔离", async () => {
    const image = await methodByKey("image_generate");
    const patched = await expectJson<MethodItem>(
      await adminMethodPatch(
        adminRequest("/api/admin/api-methods", superToken, {
          method: "PATCH",
          body: {
            id: image!.id,
            point: 8,
            billingMode: "per_call",
            unit: "次",
            qps: 0,
            apiConfigId: imageConfigId,
            enabled: true,
          },
        }),
      ),
    );
    expect(patched.code).toBe(0);

    const created = await expectJson<TaskResult>(
      await openTasksPost(
        openRequest("/api/open/ai/tasks", ownerKey, {
          method: "POST",
          body: {
            req_key: "image_generate",
            idempotency_key: `${ctx.suffix}-img-1`,
            data: { prompt: "一张咖啡主图", aspect_ratio: "1:1", count: 1 },
          },
        }),
      ),
    );
    expect(created.code).toBe(0);
    expect(created.data.req_key).toBe("image_generate");
    expect(created.data.state).toBe("succeeded");
    expect(created.data.points_charged).toBe(8);
    expect(created.data.points_refunded).toBe(0);
    expect(created.data.assets).toHaveLength(1);
    expect(await ownerPoints()).toBe(92);

    const [taskRow] = await db
      .select()
      .from(aiTasks)
      .where(eq(aiTasks.id, created.data.task_id))
      .limit(1);
    expect(taskRow?.source).toBe("openapi");
    expect((taskRow?.options as { api_method_key?: string }).api_method_key).toBe("image_generate");
    expect(taskRow?.provider).toBe(imageProvider);
    expect(taskRow?.apiConfigId).toBe(imageConfigId);

    const logs = await db
      .select()
      .from(pointLogs)
      .where(eq(pointLogs.userId, ownerId));
    expect(logs.some((log) => log.scene === "ai:image_generate" && log.points === -8)).toBe(true);

    const replay = await expectJson<TaskResult>(
      await openTasksPost(
        openRequest("/api/open/ai/tasks", ownerKey, {
          method: "POST",
          body: {
            req_key: "image_generate",
            idempotency_key: `${ctx.suffix}-img-1`,
            data: { prompt: "一张咖啡主图" },
          },
        }),
      ),
    );
    expect(replay.code).toBe(0);
    expect(replay.data.task_id).toBe(created.data.task_id);
    expect(await ownerPoints()).toBe(92);

    const detail = await expectJson<TaskResult>(
      await openTaskGet(
        openRequest(`/api/open/ai/tasks/${created.data.task_id}`, ownerKey),
        { params: Promise.resolve({ id: String(created.data.task_id) }) },
      ),
    );
    expect(detail.code).toBe(0);
    expect(detail.data.task_id).toBe(created.data.task_id);
    expect(detail.data.state).toBe("succeeded");

    const wrongKey = await expectJson<unknown>(
      await openTaskGet(
        openRequest(`/api/open/ai/tasks/${created.data.task_id}?req_key=video_generate`, ownerKey),
        { params: Promise.resolve({ id: String(created.data.task_id) }) },
      ),
    );
    expect(wrongKey.code).toBe(404);

    const crossAccount = await expectJson<unknown>(
      await openTaskGet(
        openRequest(`/api/open/ai/tasks/${created.data.task_id}`, strangerKey),
        { params: Promise.resolve({ id: String(created.data.task_id) }) },
      ),
    );
    expect(crossAccount.code).toBe(404);
  });

  it("按秒计费的方法必须传 duration 并按 点数×时长 扣费", async () => {
    const video = await methodByKey("video_generate");
    await adminMethodPatch(
      adminRequest("/api/admin/api-methods", superToken, {
        method: "PATCH",
        body: {
          id: video!.id,
          point: 12,
          billingMode: "per_second",
          unit: "秒",
          apiConfigId: videoConfigId,
          enabled: true,
        },
      }),
    );

    const missingDuration = await expectJson<unknown>(
      await openTasksPost(
        openRequest("/api/open/ai/tasks", ownerKey, {
          method: "POST",
          body: { req_key: "video_generate", data: { prompt: "镜头推进" } },
        }),
      ),
    );
    expect(missingDuration.code).toBe(400);
    expect(missingDuration.message).toContain("duration");

    const created = await expectJson<TaskResult>(
      await openTasksPost(
        openRequest("/api/open/ai/tasks", ownerKey, {
          method: "POST",
          body: { req_key: "video_generate", data: { prompt: "镜头推进", duration: 5 } },
        }),
      ),
    );
    expect(created.code).toBe(0);
    expect(created.data.points_charged).toBe(60);
    expect(created.data.state).toBe("succeeded");
    expect(await ownerPoints()).toBe(40);

    const emptyPrompt = await expectJson<unknown>(
      await openTasksPost(
        openRequest("/api/open/ai/tasks", ownerKey, {
          method: "POST",
          body: { req_key: "video_generate", data: { prompt: "  ", duration: 5 } },
        }),
      ),
    );
    expect(emptyPrompt.code).toBe(400);
  });

  it("生成失败时自动退回已预扣点数", async () => {
    const image = await methodByKey("image_generate");
    await adminMethodPatch(
      adminRequest("/api/admin/api-methods", superToken, {
        method: "PATCH",
        body: {
          id: image!.id,
          point: 8,
          billingMode: "per_call",
          unit: "次",
          apiConfigId: imageConfigId,
          enabled: true,
        },
      }),
    );
    vi.mocked(submitGenerate).mockRejectedValueOnce(new AiError("mock auth fail", 401, "auth"));

    const failed = await expectJson<TaskResult>(
      await openTasksPost(
        openRequest("/api/open/ai/tasks", ownerKey, {
          method: "POST",
          body: { req_key: "image_generate", data: { prompt: "会失败的主图" } },
        }),
      ),
    );
    expect(failed.code).toBe(0);
    expect(failed.data.state).toBe("failed");
    expect(failed.data.points_charged).toBe(8);
    expect(failed.data.points_refunded).toBe(8);
    expect(await ownerPoints()).toBe(100);
  });

  it("单方法 QPS 超限返回 429 且不扣费", async () => {
    const image = await methodByKey("image_generate");
    await adminMethodPatch(
      adminRequest("/api/admin/api-methods", superToken, {
        method: "PATCH",
        body: {
          id: image!.id,
          point: 8,
          billingMode: "per_call",
          unit: "次",
          qps: 1,
          apiConfigId: imageConfigId,
          enabled: true,
        },
      }),
    );

    const send = (prompt: string) =>
      openTasksPost(
        openRequest("/api/open/ai/tasks", ownerKey, {
          method: "POST",
          body: { req_key: "image_generate", data: { prompt } },
        }),
      ).then((response) => expectJson<TaskResult>(response));

    const results = await Promise.all([send("第一张"), send("第二张")]);
    const codes = results.map((item) => item.code).sort((a, b) => a - b);
    expect(codes).toEqual([0, 429]);
    expect(await ownerPoints()).toBe(92);
  });

  it("多路由支持主备、权重与校验，主路由镜像到旧绑定字段并参与反向引用保护", async () => {
    const routeA = await createTempConfig({
      name: ctx.name("route_a"),
      provider: ctx.name("prov_route_a"),
      model: "route-a",
      config: { scene: "image_generate", priority: -70 },
    });
    const routeB = await createTempConfig({
      name: ctx.name("route_b"),
      provider: ctx.name("prov_route_b"),
      model: "route-b",
      config: { scene: "image_generate", priority: -65 },
    });
    const image = await methodByKey("image_generate");
    const patch = (body: Record<string, unknown>) =>
      adminMethodPatch(
        adminRequest("/api/admin/api-methods", superToken, {
          method: "PATCH",
          body: { id: image!.id, ...body },
        }),
      ).then((response) => expectJson<MethodItem & { message?: string }>(response));

    const duplicate = await patch({
      routes: [
        { configId: routeA.id, priority: 10 },
        { configId: routeA.id, priority: 20 },
      ],
    });
    expect(duplicate.code).toBe(400);
    expect(duplicate.message).toContain("重复");

    const badWeight = await patch({ routes: [{ configId: routeA.id, weight: 0 }] });
    expect(badWeight.code).toBe(400);
    expect(badWeight.message).toContain("权重");

    const badPriority = await patch({ routes: [{ configId: routeA.id, priority: 1.5 }] });
    expect(badPriority.code).toBe(400);
    expect(badPriority.message).toContain("优先级");

    const emptyWhileEnabled = await patch({ routes: [] });
    expect(emptyWhileEnabled.code).toBe(400);
    expect(emptyWhileEnabled.message).toContain("至少一条启用");

    const conflict = await patch({
      routes: [{ configId: routeA.id }],
      apiConfigId: routeA.id,
    });
    expect(conflict.code).toBe(400);
    expect(conflict.message).toContain("不能同时提交");

    const saved = await patch({
      point: 8,
      billingMode: "per_call",
      unit: "次",
      qps: 0,
      enabled: true,
      routes: [
        { configId: routeB.id, priority: 20, weight: 30 },
        { configId: routeA.id, priority: 10, weight: 70 },
      ],
    });
    expect(saved.code).toBe(0);
    expect(saved.data.routes.map((route) => route.configId)).toEqual([routeA.id, routeB.id]);
    expect(saved.data.routes.map((route) => route.priority)).toEqual([10, 20]);
    expect(saved.data.routes.map((route) => route.weight)).toEqual([70, 30]);
    expect(saved.data.apiConfigId).toBe(routeA.id);
    expect(saved.data.provider).toBe(routeA.provider);
    expect(saved.data.availability.ok).toBe(true);
    expect(saved.data.availability.mode).toBe("routes");
    expect(saved.data.availability.message).toContain(routeA.name);

    const routeRows = await db
      .select()
      .from(apiMethodConfigs)
      .where(eq(apiMethodConfigs.methodId, image!.id));
    expect(routeRows).toHaveLength(2);
    expect(routeRows.every((row) => row.status === 1)).toBe(true);

    const configs = await listApiConfigs();
    const usageA = configs
      .find((item) => item.id === routeA.id)
      ?.used_by_methods?.find((method) => method.key === "image_generate");
    const usageB = configs
      .find((item) => item.id === routeB.id)
      ?.used_by_methods?.find((method) => method.key === "image_generate");
    expect(usageA).toMatchObject({ via: "both", enabled: true, primary: true, route_enabled: true });
    expect(usageB).toMatchObject({ via: "route", enabled: true, primary: false, route_enabled: true });
    await expect(saveApiConfig(configInput({ status: 0 }), routeB.id)).rejects.toThrow(
      /正被启用的接口方法引用/,
    );
    await expect(deleteApiConfig(routeB.id)).rejects.toThrow(/正被启用的接口方法引用/);

    const cleared = await patch({ enabled: false, routes: [] });
    expect(cleared.code).toBe(0);
    expect(cleared.data.routes).toHaveLength(0);
    expect(cleared.data.apiConfigId).toBeNull();
    const afterClear = await db
      .select()
      .from(apiMethodConfigs)
      .where(eq(apiMethodConfigs.methodId, image!.id));
    expect(afterClear).toHaveLength(0);

    const enableWithoutRoute = await patch({ enabled: true });
    expect(enableWithoutRoute.code).toBe(400);
    expect(enableWithoutRoute.message).toContain("绑定");

    const allDisabled = await patch({
      enabled: true,
      routes: [{ configId: routeA.id, enabled: false }],
    });
    expect(allDisabled.code).toBe(400);
    expect(allDisabled.message).toContain("启用");
  });

  it("运行期主渠道可重试失败自动切换备用渠道，鉴权失败不切换", async () => {
    const routeA = await createTempConfig({
      name: ctx.name("failover_a"),
      provider: ctx.name("prov_fo_a"),
      model: "fo-a",
      config: { scene: "image_generate", priority: -60 },
    });
    const routeB = await createTempConfig({
      name: ctx.name("failover_b"),
      provider: ctx.name("prov_fo_b"),
      model: "fo-b",
      config: { scene: "image_generate", priority: -55 },
    });
    const image = await methodByKey("image_generate");
    const patched = await expectJson<MethodItem>(
      await adminMethodPatch(
        adminRequest("/api/admin/api-methods", superToken, {
          method: "PATCH",
          body: {
            id: image!.id,
            point: 8,
            billingMode: "per_call",
            unit: "次",
            qps: 0,
            enabled: true,
            routes: [
              { configId: routeB.id, priority: 20, weight: 100 },
              { configId: routeA.id, priority: 10, weight: 100 },
            ],
          },
        }),
      ),
    );
    expect(patched.code).toBe(0);

    vi.mocked(submitGenerate)
      .mockRejectedValueOnce(new AiError("mock timeout", 504, "timeout"))
      .mockResolvedValueOnce({
        status: "succeeded",
        providerTaskId: "",
        progress: 100,
        assets: [{ url: "https://mock.local/backup.jpg", mime: "image/jpeg", file_name: "backup.jpg" }],
        message: "backup ok",
      });

    const created = await expectJson<TaskResult>(
      await openTasksPost(
        openRequest("/api/open/ai/tasks", ownerKey, {
          method: "POST",
          body: {
            req_key: "image_generate",
            idempotency_key: `${ctx.suffix}-failover-ok`,
            data: { prompt: "主备切换成功" },
          },
        }),
      ),
    );
    expect(created.code).toBe(0);
    expect(created.data.state).toBe("succeeded");
    expect(created.data.points_charged).toBe(8);
    expect(created.data.points_refunded).toBe(0);
    expect(await ownerPoints()).toBe(92);

    const calls = vi.mocked(submitGenerate).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0]?.[0].provider).toBe(routeA.provider);
    expect(calls[1]?.[0].provider).toBe(routeB.provider);
    const [taskRow] = await db
      .select()
      .from(aiTasks)
      .where(eq(aiTasks.id, created.data.task_id))
      .limit(1);
    expect(taskRow?.apiConfigId).toBe(routeB.id);
    expect(taskRow?.provider).toBe(routeB.provider);
    expect(taskRow?.model).toBe("fo-b");
    const taskOptions = taskRow?.options as {
      route_config_ids?: number[];
      api_config_id?: number;
      api_config_name?: string;
      api_vendor?: string;
    };
    expect(taskOptions.route_config_ids).toEqual([routeA.id, routeB.id]);
    expect(taskOptions.api_config_id).toBe(routeB.id);
    expect(taskOptions.api_config_name).toBe(routeB.name);
    expect(taskOptions.api_vendor).toBe(routeB.provider);
    const [callRow] = await db
      .select()
      .from(modelCalls)
      .where(eq(modelCalls.userId, ownerId))
      .orderBy(desc(modelCalls.id))
      .limit(1);
    expect(callRow?.meta).toMatchObject({
      task_id: created.data.task_id,
      api_config_id: routeB.id,
      api_config_name: routeB.name,
      api_vendor: routeB.provider,
    });

    vi.mocked(submitGenerate).mockReset();
    vi.mocked(submitGenerate).mockRejectedValueOnce(new AiError("mock auth", 401, "auth"));
    const failed = await expectJson<TaskResult>(
      await openTasksPost(
        openRequest("/api/open/ai/tasks", ownerKey, {
          method: "POST",
          body: {
            req_key: "image_generate",
            idempotency_key: `${ctx.suffix}-failover-auth`,
            data: { prompt: "鉴权失败不切换" },
          },
        }),
      ),
    );
    expect(failed.code).toBe(0);
    expect(failed.data.state).toBe("failed");
    expect(failed.data.points_refunded).toBe(8);
    expect(await ownerPoints()).toBe(92);
    expect(vi.mocked(submitGenerate)).toHaveBeenCalledTimes(1);
    const [failedRow] = await db
      .select()
      .from(aiTasks)
      .where(eq(aiTasks.id, failed.data.task_id))
      .limit(1);
    expect(failedRow?.apiConfigId).toBe(routeA.id);
    expect(failedRow?.provider).toBe(routeA.provider);
  });

  it("同步能力按方法执行、记录结果与归因日志，失败退点且幂等键不重复扣费", async () => {
    const textCfg = await createTempConfig({
      name: ctx.name("sync_text"),
      provider: ctx.name("prov_sync_text"),
      model: "mock-copy",
      config: { scene: "copy_generate", priority: -50 },
    });
    const ttsCfg = await createTempConfig({
      name: ctx.name("sync_tts"),
      provider: ctx.name("prov_sync_tts"),
      model: "mock-tts",
      config: { scene: "tts_generate", priority: -50 },
    });
    const linkCfg = await createTempConfig({
      name: ctx.name("sync_link"),
      provider: ctx.name("prov_sync_link"),
      model: "mock-link",
      config: { scene: "link_parse", priority: -50 },
    });
    const visionCfg = await createTempConfig({
      name: ctx.name("sync_vision"),
      provider: ctx.name("prov_sync_vision"),
      model: "mock-vision",
      config: { scene: "vision_analyze", priority: -50 },
    });
    const asrCfg = await createTempConfig({
      name: ctx.name("sync_asr"),
      provider: ctx.name("prov_sync_asr"),
      model: "mock-asr",
      config: { scene: "asr_transcribe", priority: -50 },
    });
    const otherTextCfg = await createTempConfig({
      name: ctx.name("sync_text_other"),
      provider: ctx.name("prov_sync_text_other"),
      model: "mock-copy-2",
      config: { scene: "copy_generate", priority: -40 },
    });

    const routes: [string, number][] = [
      ["copy_generate", textCfg.id],
      ["tts_generate", ttsCfg.id],
      ["link_parse", linkCfg.id],
      ["vision_analyze", visionCfg.id],
      ["asr_transcribe", asrCfg.id],
    ];
    for (const [key, configId] of routes) {
      const row = await methodByKey(key);
      const response = await expectJson<MethodItem>(
        await adminMethodPatch(
          adminRequest("/api/admin/api-methods", superToken, {
            method: "PATCH",
            body: {
              id: row!.id,
              point: 1,
              billingMode: "per_call",
              unit: "次",
              priceTiers: {},
              priceRules: {},
              dynamicRules: {},
              qps: 0,
              enabled: true,
              routes: [{ configId, priority: 10, weight: 100 }],
            },
          }),
        ),
      );
      expect(response.code).toBe(0);
    }

    const call = (reqKey: string, data: Record<string, unknown>, idempotencyKey?: string) =>
      openTasksPost(
        openRequest("/api/open/ai/tasks", ownerKey, {
          method: "POST",
          body: { req_key: reqKey, data, ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}) },
        }),
      ).then((response) =>
        expectJson<TaskResult & { result?: Record<string, unknown> }>(response),
      );

    const textFirst = await call(
      "copy_generate",
      { prompt: "写一句文案" },
      `${ctx.suffix}-sync-copy`,
    );
    expect(textFirst.code).toBe(0);
    expect(textFirst.data.state).toBe("succeeded");
    expect(textFirst.data.result?.text).toBe("mock copy text");
    expect(textFirst.data.points_charged).toBe(1);
    expect(await ownerPoints()).toBe(99);

    const textReplay = await call(
      "copy_generate",
      { prompt: "写一句文案" },
      `${ctx.suffix}-sync-copy`,
    );
    expect(textReplay.code).toBe(0);
    expect(textReplay.data.task_id).toBe(textFirst.data.task_id);
    expect(await ownerPoints()).toBe(99);

    const tts = await call("tts_generate", { text: "口播文本", voice: "alloy", speed: 1.1 });
    expect(tts.code).toBe(0);
    expect(tts.data.state).toBe("succeeded");
    expect(tts.data.result).toMatchObject({
      audio_url: "/api/media/mock-speech.mp3",
      voice: "alloy",
      mime: "audio/mpeg",
    });
    expect(await ownerPoints()).toBe(98);

    const link = await call("link_parse", { url: "https://v.mock.local/share/1" });
    expect(link.code).toBe(0);
    expect(link.data.result).toMatchObject({ title: "Mock 链接标题", type: "video" });

    const vision = await call("vision_analyze", { image_url: "https://mock.local/img.jpg" });
    expect(vision.code).toBe(0);
    expect(vision.data.result).toMatchObject({ raw: '{"主体":"杯子"}', data: { 主体: "杯子" } });

    const asr = await call("asr_transcribe", { file_url: "https://mock.local/audio.mp3" });
    expect(asr.code).toBe(0);
    expect(asr.data.result).toMatchObject({
      text: "mock transcript",
      segments: [{ text: "mock transcript", start_sec: 0, end_sec: 1.2 }],
    });
    expect(await ownerPoints()).toBe(95);

    vi.mocked(chatCompletion).mockRejectedValueOnce(new AiError("mock chat fail", 500, "upstream"));
    const failed = await call(
      "copy_generate",
      { prompt: "会失败的文案" },
      `${ctx.suffix}-sync-copy-fail`,
    );
    expect(failed.code).toBe(0);
    expect(failed.data.state).toBe("failed");
    expect(failed.data.points_charged).toBe(1);
    expect(failed.data.points_refunded).toBe(1);
    expect(await ownerPoints()).toBe(95);

    const logsResponse = await expectJson<{
      items: {
        methodKey: string;
        apiConfigId: number | null;
        apiConfigProvider?: string;
        apiConfigName?: string;
        apiVendor?: string;
        statusCode: number;
      }[];
      total: number;
    }>(
      await adminLogsGet(
        adminRequest(
          `/api/admin/open-api/logs?method_key=copy_generate&api_config_id=${textCfg.id}&days=30&limit=50`,
          superToken,
        ),
      ),
    );
    expect(logsResponse.code).toBe(0);
    expect(logsResponse.data.total).toBeGreaterThanOrEqual(3);
    expect(
      logsResponse.data.items.every(
        (item) =>
          item.methodKey === "copy_generate" &&
          item.apiConfigId === textCfg.id &&
          item.apiConfigProvider === textCfg.provider &&
          item.apiConfigName === textCfg.name &&
          item.apiVendor === textCfg.provider,
      ),
    ).toBe(true);

    const otherLogs = await expectJson<{ total: number }>(
      await adminLogsGet(
        adminRequest(
          `/api/admin/open-api/logs?method_key=copy_generate&api_config_id=${otherTextCfg.id}&days=30`,
          superToken,
        ),
      ),
    );
    expect(otherLogs.data.total).toBe(0);

    const stats = await getApiObservabilityStats(30);
    expect(stats.byMethod.copy_generate?.requests).toBeGreaterThanOrEqual(3);
    expect(stats.byMethod.copy_generate?.failed).toBe(0);
    expect(stats.byMethod.copy_generate?.taskCount).toBe(2);
    expect(stats.byMethod.copy_generate?.pointsConsumed).toBe(1);
    expect(stats.byConfig[String(textCfg.id)]?.requests).toBeGreaterThanOrEqual(3);
    expect(stats.byConfig[String(textCfg.id)]?.taskCount).toBe(2);

    const calls = await db
      .select()
      .from(modelCalls)
      .where(eq(modelCalls.userId, ownerId));
    const textCalls = calls.filter(
      (item) => (item.meta as { api_method_key?: string }).api_method_key === "copy_generate",
    );
    expect(textCalls.some((item) => item.status === "succeeded" && item.capability === "text.generate")).toBe(true);
    expect(textCalls.some((item) => item.status === "failed")).toBe(true);
    expect(
      textCalls.every(
        (item) =>
          (item.meta as { api_config_name?: string }).api_config_name === textCfg.name &&
          (item.meta as { api_vendor?: string }).api_vendor === textCfg.provider,
      ),
    ).toBe(true);
  }, 180_000);

  it("后台可创建、修改、删除自定义方法并校验目录冲突与同步计费方式", async () => {
    const textCfg = await createTempConfig({
      name: ctx.name("custom_text_cfg"),
      provider: ctx.name("prov_custom_text"),
      model: "custom-chat",
      config: { scene: "copy_generate", priority: -45 },
    });
    const customKey = `custom_${ctx.suffix}`;
    const create = (body: Record<string, unknown>) =>
      adminMethodPost(
        adminRequest("/api/admin/api-methods", superToken, { method: "POST", body }),
      ).then((response) => expectJson<MethodItem & { message?: string }>(response));

    const created = await create({
      key: customKey,
      name: "自定义文案",
      type: "text",
      capability: "text.generate",
      category: "text",
      description: "自定义方法说明",
      content: "自定义调用说明",
      point: 7,
      billingMode: "per_call",
      unit: "次",
      qps: 1,
      enabled: true,
      routes: [{ configId: textCfg.id, priority: 5, weight: 100 }],
    });
    expect(created.code).toBe(0);
    expect(created.data.key).toBe(customKey);
    expect(created.data.syncSource).toBe("custom");
    expect(created.data.apiConfigId).toBe(textCfg.id);
    expect(created.data.provider).toBe(textCfg.provider);
    expect(created.data.routes).toHaveLength(1);
    expect(created.data.availability.ok).toBe(true);
    expect(created.data.availability.mode).toBe("bound");
    expect(created.data.requestSchema.required).toEqual(["prompt"]);

    const duplicate = await create({ key: customKey, name: "重复", type: "text" });
    expect(duplicate.code).toBe(409);

    const catalogConflict = await create({
      key: "image_generate",
      name: "与目录冲突",
      type: "image",
    });
    expect(catalogConflict.code).toBe(409);

    const badKey = await create({ key: "Bad Key!", name: "非法标识", type: "text" });
    expect(badKey.code).toBe(400);

    const syncPerSecond = await create({
      key: `custom_tts_${ctx.suffix}`,
      name: "同步按秒",
      type: "tts",
      billingMode: "per_second",
    });
    expect(syncPerSecond.code).toBe(400);
    expect(syncPerSecond.message).toContain("按秒");

    const updated = await expectJson<MethodItem>(
      await adminMethodPatch(
        adminRequest("/api/admin/api-methods", superToken, {
          method: "PATCH",
          body: {
            id: created.data.id,
            name: "自定义文案二",
            description: "更新说明",
            content: "更新调用说明",
            point: 9,
          },
        }),
      ),
    );
    expect(updated.code).toBe(0);
    expect(updated.data.name).toBe("自定义文案二");
    expect(updated.data.point).toBe(9);
    expect(updated.data.syncSource).toBe("custom");

    const builtin = await methodByKey("copy_generate");
    const builtinRename = await expectJson<{ message?: string }>(
      await adminMethodPatch(
        adminRequest("/api/admin/api-methods", superToken, {
          method: "PATCH",
          body: { id: builtin!.id, name: "不允许改名" },
        }),
      ),
    );
    expect(builtinRename.code).toBe(400);
    expect(builtinRename.message).toContain("目录同步");

    const builtinDelete = await expectJson<{ message?: string }>(
      await adminMethodDelete(
        adminRequest(`/api/admin/api-methods?id=${builtin!.id}`, superToken, { method: "DELETE" }),
      ),
    );
    expect(builtinDelete.code).toBe(400);
    expect(builtinDelete.message).toContain("不能删除");

    const deleted = await expectJson<{ id: number }>(
      await adminMethodDelete(
        adminRequest(`/api/admin/api-methods?id=${created.data.id}`, superToken, {
          method: "DELETE",
        }),
      ),
    );
    expect(deleted.code).toBe(0);
    expect(deleted.data.id).toBe(created.data.id);
    expect(await methodByKey(customKey)).toBeUndefined();

    const audit = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.targetId, customKey));
    expect(audit.some((row) => row.action === "openapi.method.create")).toBe(true);
    expect(audit.some((row) => row.action === "openapi.method.delete")).toBe(true);
  });

  it("统一保存接口在同一事务内提交扣点、路由与渠道成本并写入汇总审计", async () => {
    const cfgA = await createTempConfig({
      name: ctx.name("save_a"),
      provider: ctx.name("prov_save_a"),
      model: "save-a",
      config: { scene: "image_generate", priority: -30 },
    });
    const cfgB = await createTempConfig({
      name: ctx.name("save_b"),
      provider: ctx.name("prov_save_b"),
      model: "save-b",
      config: { scene: "image_generate", priority: -20 },
    });
    const customKey = `custom_save_${ctx.suffix}`;
    const created = await expectJson<MethodItem>(
      await adminMethodPost(
        adminRequest("/api/admin/api-methods", superToken, {
          method: "POST",
          body: {
            key: customKey,
            name: "统一保存测试",
            type: "image",
            capability: "image.generate",
            point: 5,
            billingMode: "per_call",
            unit: "次",
            enabled: true,
            routes: [{ configId: cfgA.id, priority: 0, weight: 100 }],
          },
        }),
      ),
    );
    expect(created.code).toBe(0);

    const saved = await expectJson<{
      method: MethodItem | null;
      channels: Array<{ id: number; pricing: Record<string, unknown>; summary: string }>;
    }>(
      await adminMethodSave(
        adminRequest("/api/admin/api-methods/save", superToken, {
          method: "PUT",
          body: {
            id: created.data.id,
            point: 13,
            billingMode: "per_call",
            unit: "次",
            routes: [
              { configId: cfgA.id, priority: 0, weight: 100 },
              { configId: cfgB.id, priority: 10, weight: 50 },
            ],
            channelCosts: [
              { configId: cfgA.id, costUnit: "per_call", priceCents: 35 },
              { configId: cfgB.id, costUnit: "per_image", priceCents: 20 },
            ],
          },
        }),
      ),
    );
    expect(saved.code).toBe(0);
    expect(saved.data.method?.point).toBe(13);
    expect(saved.data.method?.routes.map((route) => route.configId)).toEqual([cfgA.id, cfgB.id]);
    expect(saved.data.channels.map((item) => item.id)).toEqual([cfgA.id, cfgB.id]);

    const configs = await db
      .select()
      .from(apiConfigs)
      .where(inArray(apiConfigs.id, [cfgA.id, cfgB.id]));
    const costOf = (id: number) => {
      const row = configs.find((item) => item.id === id);
      return ((row?.config as Record<string, unknown> | undefined)?.params ?? {}) as Record<
        string,
        unknown
      >;
    };
    expect(costOf(cfgA.id).cost_price_cents).toBe(35);
    expect(costOf(cfgB.id).cost_price_cents).toBe(20);

    const audits = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, "billing.write_set.save"))
      .orderBy(desc(auditLogs.id))
      .limit(1);
    expect(audits[0]?.targetId).toBe(customKey);
    const auditAfter = audits[0]?.after as {
      method?: { point?: number; routes?: Array<{ configId: number }> };
      channelCosts?: Array<{ configId: number; summary?: string }>;
    } | null;
    expect(auditAfter?.method?.point).toBe(13);
    expect(auditAfter?.method?.routes?.map((route) => route.configId)).toEqual([cfgA.id, cfgB.id]);
    expect(auditAfter?.channelCosts).toHaveLength(2);

    const failed = await expectJson<unknown>(
      await adminMethodSave(
        adminRequest("/api/admin/api-methods/save", superToken, {
          method: "PUT",
          body: {
            id: created.data.id,
            point: 99,
            channelCosts: [{ configId: cfgA.id, costUnit: "per_call", priceCents: 0 }],
          },
        }),
      ),
    );
    expect(failed.code).toBe(400);
    const afterFailure = await methodByKey(customKey);
    expect(afterFailure?.point).toBe(13);

    const costOnly = await expectJson<{
      method: MethodItem | null;
      channels: Array<{ id: number }>;
    }>(
      await adminMethodSave(
        adminRequest("/api/admin/api-methods/save", superToken, {
          method: "PUT",
          body: { channelCosts: [{ configId: cfgA.id, costUnit: "per_image", priceCents: 25 }] },
        }),
      ),
    );
    expect(costOnly.code).toBe(0);
    expect(costOnly.data.method).toBeNull();
    expect(costOnly.data.channels[0]?.id).toBe(cfgA.id);

    const forbidden = await expectJson<unknown>(
      await adminMethodSave(
        adminRequest("/api/admin/api-methods/save", operatorToken, {
          method: "PUT",
          body: { id: created.data.id, point: 1 },
        }),
      ),
    );
    expect(forbidden.code).toBe(403);
  });
});
