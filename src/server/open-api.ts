import { createHash, createHmac, randomBytes } from "node:crypto";

import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";

import { vendorLabelForProvider } from "@/lib/provider-labels";
import {
  analyticsEvents,
  apiClients,
  apiConfigs,
  apiRequestLogs,
  db,
  projects,
  users,
  webhookDeliveries,
  webhookEndpoints,
} from "@/server/db";
import { handleManageRequest, SYSTEM_SESSION } from "@/server/manage";
import { ManageError } from "@/server/manage-shared";
import { consumeRateLimit } from "@/server/rate-limit";

export const API_SCOPES = [
  "events:read",
  "projects:read",
  "tasks:read",
  "orders:read",
  "runs:read",
  "runs:write",
  "deliverables:read",
  "deliverables:export",
  "ai:invoke",
] as const;
export type ApiScope = (typeof API_SCOPES)[number];

/** 涉及账号归属与计费的权限范围：客户端必须绑定用户后才能调用。 */
export const OWNER_API_SCOPES = [
  "runs:read",
  "runs:write",
  "deliverables:read",
  "deliverables:export",
  "ai:invoke",
] as const;

export type OpenApiClient = typeof apiClients.$inferSelect;

export const WEBHOOK_EVENTS = [
  "project.created",
  "work.shared",
  "submission.created",
  "order.paid",
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

const RATE_WINDOW_MS = 60_000;

function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

function envelope(code: number, message: string, data: unknown = null): Response {
  return Response.json({ code, message, data }, { status: code === 0 ? 200 : code });
}

export type ApiClientSummary = {
  id: number;
  name: string;
  userId: number | null;
  ownerUsername: string;
  ownerNickname: string;
  keyPrefix: string;
  scopes: string[];
  rateLimitPerMin: number;
  status: string;
  remark: string;
  createdBy: string;
  requestCount: number;
  lastUsedAt: string;
  createTime: string;
};

type OwnerInfo = { username: string; nickname: string };

function clientRow(row: typeof apiClients.$inferSelect, owner?: OwnerInfo | null): ApiClientSummary {
  return {
    id: row.id,
    name: row.name,
    userId: row.userId ?? null,
    ownerUsername: owner?.username ?? "",
    ownerNickname: owner?.nickname ?? "",
    keyPrefix: row.keyPrefix,
    scopes: Array.isArray(row.scopes) ? (row.scopes as string[]) : [],
    rateLimitPerMin: row.rateLimitPerMin,
    status: row.status,
    remark: row.remark,
    createdBy: row.createdBy,
    requestCount: row.requestCount,
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : "",
    createTime: row.createTime.toISOString(),
  };
}

function parseOwnerId(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isInteger(value) || value <= 0) {
    throw Object.assign(new Error("绑定用户 ID 不合法"), { status: 400 });
  }
  return value;
}

function needsOwner(scopes: string[]): boolean {
  return scopes.some((scope) => (OWNER_API_SCOPES as readonly string[]).includes(scope));
}

function assertOwnerBinding(scopes: string[], userId: number | null): void {
  if (needsOwner(scopes) && !userId) {
    throw Object.assign(new Error("授予 runs / deliverables / ai:invoke 权限时必须绑定用户账户"), {
      status: 400,
    });
  }
}

async function loadOwner(userId: number): Promise<OwnerInfo> {
  const [row] = await db
    .select({ username: users.username, nickname: users.nickname, status: users.status })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!row) throw Object.assign(new Error("绑定用户不存在"), { status: 400 });
  if (row.status !== 1) throw Object.assign(new Error("绑定用户已停用"), { status: 400 });
  return { username: row.username, nickname: row.nickname };
}

export async function listApiClients(): Promise<ApiClientSummary[]> {
  const rows = await db
    .select({ client: apiClients, username: users.username, nickname: users.nickname })
    .from(apiClients)
    .leftJoin(users, eq(apiClients.userId, users.id))
    .orderBy(desc(apiClients.updateTime))
    .limit(100);
  return rows.map((row) =>
    clientRow(
      row.client,
      row.username ? { username: row.username, nickname: row.nickname ?? "" } : null,
    ),
  );
}

export async function createApiClient(input: {
  name: string;
  scopes: string[];
  rateLimitPerMin: number;
  remark: string;
  createdBy: string;
  userId?: number | null;
}): Promise<{ client: ApiClientSummary; secret: string }> {
  const userId = parseOwnerId(input.userId);
  assertOwnerBinding(input.scopes, userId);
  const owner = userId ? await loadOwner(userId) : null;
  const secret = `mj_live_${randomBytes(24).toString("hex")}`;
  const [row] = await db
    .insert(apiClients)
    .values({
      name: input.name.slice(0, 128),
      userId,
      keyPrefix: secret.slice(0, 16),
      keyHash: hashKey(secret),
      scopes: input.scopes,
      rateLimitPerMin: Math.min(600, Math.max(1, Math.round(input.rateLimitPerMin))),
      remark: input.remark.slice(0, 500),
      createdBy: input.createdBy,
    })
    .returning();
  return { client: clientRow(row, owner), secret };
}

export async function updateApiClient(
  id: number,
  patch: {
    name?: string;
    scopes?: string[];
    rateLimitPerMin?: number;
    status?: string;
    remark?: string;
    userId?: number | null;
  },
): Promise<ApiClientSummary> {
  const rows = await db.select().from(apiClients).where(eq(apiClients.id, id)).limit(1);
  const current = rows[0];
  if (!current) throw Object.assign(new Error("客户端不存在"), { status: 404 });

  const scopes = patch.scopes ?? (current.scopes as string[]);
  const userId =
    patch.userId !== undefined ? parseOwnerId(patch.userId) : (current.userId ?? null);
  assertOwnerBinding(scopes, userId);
  const owner = userId ? await loadOwner(userId) : null;

  const [row] = await db
    .update(apiClients)
    .set({
      name: patch.name !== undefined ? patch.name.slice(0, 128) : current.name,
      userId,
      scopes,
      rateLimitPerMin:
        patch.rateLimitPerMin !== undefined
          ? Math.min(600, Math.max(1, Math.round(patch.rateLimitPerMin)))
          : current.rateLimitPerMin,
      status: patch.status === "disabled" ? "disabled" : patch.status === "active" ? "active" : current.status,
      remark: patch.remark !== undefined ? patch.remark.slice(0, 500) : current.remark,
      updateTime: new Date(),
    })
    .where(eq(apiClients.id, id))
    .returning();
  return clientRow(row, owner);
}

export async function deleteApiClient(id: number): Promise<void> {
  await db.delete(apiClients).where(eq(apiClients.id, id));
}

function readKey(request: Request): string {
  const header = request.headers.get("authorization")?.trim() ?? "";
  if (header.toLowerCase().startsWith("bearer ")) return header.slice(7).trim();
  return request.headers.get("x-api-key")?.trim() ?? "";
}

async function rateLimited(clientId: number, limitPerMin: number): Promise<boolean> {
  return !(await consumeRateLimit(`client:${clientId}`, limitPerMin, RATE_WINDOW_MS));
}

export type OpenApiLogContext = {
  methodKey?: string;
  apiConfigId?: number | null;
};

export async function writeApiRequestLog(input: {
  clientId: number;
  method: string;
  path: string;
  statusCode: number;
  latencyMs: number;
  ip: string;
  message?: string;
  methodKey?: string;
  apiConfigId?: number | null;
}): Promise<void> {
  try {
    await db.insert(apiRequestLogs).values({
      clientId: input.clientId,
      method: input.method.slice(0, 8),
      path: input.path.slice(0, 255),
      statusCode: input.statusCode,
      latencyMs: input.latencyMs,
      ip: input.ip.slice(0, 64),
      message: (input.message ?? "").slice(0, 500),
      methodKey: (input.methodKey ?? "").slice(0, 64),
      apiConfigId: input.apiConfigId ?? null,
    });
  } catch {
    // 日志失败不影响开放接口返回
  }
}

async function authenticate(
  request: Request,
  scope: ApiScope,
): Promise<{ client: OpenApiClient } | { error: Response }> {
  const key = readKey(request);
  if (!key) return { error: envelope(401, "缺少 API Key（Authorization: Bearer <key>）") };
  if (!key.startsWith("mj_live_")) return { error: envelope(401, "API Key 格式不正确") };

  const rows = await db
    .select()
    .from(apiClients)
    .where(eq(apiClients.keyPrefix, key.slice(0, 16)))
    .limit(1);
  const client = rows[0];
  if (!client || client.keyHash !== hashKey(key)) return { error: envelope(401, "API Key 无效") };
  if (client.status !== "active") return { error: envelope(403, "API Key 已停用") };

  const scopes = Array.isArray(client.scopes) ? (client.scopes as string[]) : [];
  if (!scopes.includes(scope)) return { error: envelope(403, `缺少权限范围 ${scope}`) };

  if (await rateLimited(client.id, client.rateLimitPerMin)) {
    return { error: envelope(429, `超出限流（${client.rateLimitPerMin} 次/分钟）`) };
  }

  await db
    .update(apiClients)
    .set({ lastUsedAt: new Date(), requestCount: sql`${apiClients.requestCount} + 1` })
    .where(eq(apiClients.id, client.id));

  return { client };
}

/** 生产数据接口必须绑定用户账号，所有读写均以该账号为归属边界。 */
export function requireOpenApiOwner(client: OpenApiClient): number {
  const userId = Number(client.userId ?? 0);
  if (!Number.isInteger(userId) || userId <= 0) {
    throw Object.assign(new Error("API 客户端未绑定用户账户，不能访问生产数据"), {
      status: 403,
    });
  }
  return userId;
}

/**
 * 开放接口统一入口：鉴权 → 限流 → 执行业务 → 写调用日志。
 * 所有返回均为 `{code,message,data}`，HTTP 状态与 code 对齐。
 */
export async function runOpenApi(
  request: Request,
  scope: ApiScope,
  handler: (
    client: OpenApiClient,
    log: OpenApiLogContext,
  ) => Promise<{ data: unknown; message?: string }>,
): Promise<Response> {
  const startedAt = Date.now();
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  const auth = await authenticate(request, scope);

  if ("error" in auth) {
    return auth.error;
  }

  const client = auth.client;
  const url = new URL(request.url);
  const log: OpenApiLogContext = {};
  let statusCode = 200;
  let message = "ok";
  try {
    const result = await handler(client, log);
    message = result.message ?? "ok";
    return envelope(0, message, result.data);
  } catch (error) {
    statusCode = (error as { status?: number }).status ?? 500;
    message = error instanceof Error ? error.message : "开放接口执行失败";
    return envelope(statusCode, message);
  } finally {
    await writeApiRequestLog({
      clientId: client.id,
      method: request.method,
      path: url.pathname,
      statusCode,
      latencyMs: Date.now() - startedAt,
      ip,
      message,
      methodKey: log.methodKey,
      apiConfigId: log.apiConfigId,
    });
  }
}

export type OpenApiBinaryResult = {
  data: Uint8Array;
  fileName: string;
  contentType?: string;
  message?: string;
};

/** 导出包等二进制接口复用同一套鉴权、限流与调用日志；错误仍返回 JSON。 */
export async function runOpenApiBinary(
  request: Request,
  scope: ApiScope,
  handler: (client: OpenApiClient, log: OpenApiLogContext) => Promise<OpenApiBinaryResult>,
): Promise<Response> {
  const startedAt = Date.now();
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  const auth = await authenticate(request, scope);

  if ("error" in auth) {
    return auth.error;
  }

  const client = auth.client;
  const url = new URL(request.url);
  const log: OpenApiLogContext = {};
  let statusCode = 200;
  let message = "ok";
  try {
    const result = await handler(client, log);
    message = result.message ?? "ok";
    const safeName = result.fileName.replace(/["\r\n]/g, "");
    return new Response(new Uint8Array(result.data), {
      status: 200,
      headers: {
        "Content-Type": result.contentType ?? "application/octet-stream",
        "Content-Length": String(result.data.byteLength),
        "Content-Disposition": `attachment; filename="${safeName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    statusCode = (error as { status?: number }).status ?? 500;
    message = error instanceof Error ? error.message : "开放接口导出失败";
    return envelope(statusCode, message);
  } finally {
    await writeApiRequestLog({
      clientId: client.id,
      method: request.method,
      path: url.pathname,
      statusCode,
      latencyMs: Date.now() - startedAt,
      ip,
      message,
      methodKey: log.methodKey,
      apiConfigId: log.apiConfigId,
    });
  }
}

export async function listOpenApiProjects(options: {
  limit: number;
  offset: number;
  agentId: string;
}) {
  const conditions = [];
  if (options.agentId) conditions.push(eq(projects.agentId, options.agentId));
  const where = conditions.length > 0 ? and(...conditions) : undefined;
  const [rows, totals] = await Promise.all([
    db
      .select({
        id: projects.id,
        externalUserId: projects.externalUserId,
        agentId: projects.agentId,
        type: projects.type,
        title: projects.title,
        status: projects.status,
        coverUrl: projects.coverUrl,
        createTime: projects.createTime,
        updateTime: projects.updateTime,
      })
      .from(projects)
      .where(where)
      .orderBy(desc(projects.updateTime))
      .limit(options.limit)
      .offset(options.offset),
    db.select({ value: sql<number>`count(*)::int` }).from(projects).where(where),
  ]);
  return {
    items: rows.map((row) => ({
      ...row,
      createTime: row.createTime.toISOString(),
      updateTime: row.updateTime.toISOString(),
    })),
    total: Number(totals[0]?.value ?? 0),
  };
}

export async function listOpenApiEvents(options: { limit: number; offset: number; days: number }) {
  const since = new Date(Date.now() - Math.min(Math.max(options.days, 1), 30) * 86_400_000);
  const [rows, totals] = await Promise.all([
    db
      .select({
        id: analyticsEvents.id,
        eventName: analyticsEvents.eventName,
        externalUserId: analyticsEvents.externalUserId,
        agentId: analyticsEvents.agentId,
        projectId: analyticsEvents.projectId,
        eventTime: analyticsEvents.eventTime,
      })
      .from(analyticsEvents)
      .where(gte(analyticsEvents.eventTime, since))
      .orderBy(desc(analyticsEvents.eventTime))
      .limit(options.limit)
      .offset(options.offset),
    db
      .select({ value: sql<number>`count(*)::int` })
      .from(analyticsEvents)
      .where(gte(analyticsEvents.eventTime, since)),
  ]);
  return {
    items: rows.map((row) => ({ ...row, eventTime: row.eventTime.toISOString() })),
    total: Number(totals[0]?.value ?? 0),
  };
}

/** 开放接口的任务/订单查询：直接走本地后台分发器，无需源站管理令牌。 */
export async function fetchRemoteForOpenApi<T>(
  path: string,
): Promise<{ value: T | null; error: string; code: number }> {
  try {
    const value = await handleManageRequest(
      new Request(`http://local${path}`),
      path,
      "GET",
      { session: SYSTEM_SESSION, audit: false },
    );
    return { value: value as T, error: "", code: 0 };
  } catch (error) {
    const failure = error instanceof ManageError ? error : null;
    return {
      value: null,
      error: error instanceof Error ? error.message : "本地接口请求失败",
      code: failure?.code ?? 502,
    };
  }
}

/* -------------------------------------------------------------------------- */
/*                                Webhooks                                    */
/* -------------------------------------------------------------------------- */

export type WebhookEndpointItem = {
  id: number;
  name: string;
  url: string;
  events: string[];
  status: string;
  hasSecret: boolean;
  failureCount: number;
  lastStatus: string;
  lastMessage: string;
  lastTriggeredAt: string;
  createdBy: string;
  createTime: string;
};

const WEBHOOK_SECRET_MIN_LENGTH = 16;

export function assertWebhookSecret(value: string): string {
  const secret = value.trim();
  if (!secret) throw Object.assign(new Error("请填写 Webhook 签名密钥"), { status: 400 });
  if (secret.length < WEBHOOK_SECRET_MIN_LENGTH) {
    throw Object.assign(new Error(`签名密钥至少 ${WEBHOOK_SECRET_MIN_LENGTH} 位`), { status: 400 });
  }
  if (secret.length > 128) {
    throw Object.assign(new Error("签名密钥不能超过 128 位"), { status: 400 });
  }
  return secret;
}

export function webhookSignature(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

function webhookRow(row: typeof webhookEndpoints.$inferSelect): WebhookEndpointItem {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    events: Array.isArray(row.events) ? (row.events as string[]) : [],
    status: row.status,
    hasSecret: row.secret.trim().length >= WEBHOOK_SECRET_MIN_LENGTH,
    failureCount: row.failureCount,
    lastStatus: row.lastStatus,
    lastMessage: row.lastMessage,
    lastTriggeredAt: row.lastTriggeredAt ? row.lastTriggeredAt.toISOString() : "",
    createdBy: row.createdBy,
    createTime: row.createTime.toISOString(),
  };
}

export async function listWebhookEndpoints(): Promise<WebhookEndpointItem[]> {
  const rows = await db.select().from(webhookEndpoints).orderBy(desc(webhookEndpoints.updateTime)).limit(100);
  return rows.map(webhookRow);
}

function validateEndpoint(input: { url: string; events: string[] }): void {
  let parsed: URL;
  try {
    parsed = new URL(input.url);
  } catch {
    throw Object.assign(new Error("Webhook 地址格式不正确"), { status: 400 });
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw Object.assign(new Error("Webhook 仅支持 http/https"), { status: 400 });
  }
  if (!input.events.length) {
    throw Object.assign(new Error("至少订阅一个事件"), { status: 400 });
  }
}

export async function createWebhookEndpoint(input: {
  name: string;
  url: string;
  secret: string;
  events: string[];
  createdBy: string;
}): Promise<WebhookEndpointItem> {
  validateEndpoint(input);
  const secret = assertWebhookSecret(input.secret);
  const [row] = await db
    .insert(webhookEndpoints)
    .values({
      name: input.name.slice(0, 128),
      url: input.url,
      secret,
      events: input.events,
      createdBy: input.createdBy,
    })
    .returning();
  return webhookRow(row);
}

export async function updateWebhookEndpoint(
  id: number,
  patch: { name?: string; url?: string; secret?: string; events?: string[]; status?: string },
): Promise<WebhookEndpointItem> {
  const rows = await db.select().from(webhookEndpoints).where(eq(webhookEndpoints.id, id)).limit(1);
  const current = rows[0];
  if (!current) throw Object.assign(new Error("Webhook 不存在"), { status: 404 });

  const nextUrl = patch.url ?? current.url;
  const nextEvents = patch.events ?? (current.events as string[]);
  validateEndpoint({ url: nextUrl, events: nextEvents });
  const nextSecret = patch.secret !== undefined ? assertWebhookSecret(patch.secret) : current.secret;

  const [row] = await db
    .update(webhookEndpoints)
    .set({
      name: patch.name !== undefined ? patch.name.slice(0, 128) : current.name,
      url: nextUrl,
      secret: nextSecret,
      events: nextEvents,
      status: patch.status === "disabled" ? "disabled" : patch.status === "active" ? "active" : current.status,
      updateTime: new Date(),
    })
    .where(eq(webhookEndpoints.id, id))
    .returning();
  return webhookRow(row);
}

export async function deleteWebhookEndpoint(id: number): Promise<void> {
  await db.delete(webhookEndpoints).where(eq(webhookEndpoints.id, id));
}

export async function listWebhookDeliveries(limit = 50) {
  const rows = await db
    .select()
    .from(webhookDeliveries)
    .orderBy(desc(webhookDeliveries.createTime))
    .limit(Math.min(200, Math.max(1, limit)));
  return rows.map((row) => ({
    id: row.id,
    endpointId: row.endpointId,
    event: row.event,
    status: row.status,
    attempts: row.attempts,
    responseStatus: row.responseStatus,
    message: row.message,
    durationMs: row.durationMs,
    createTime: row.createTime.toISOString(),
  }));
}

/**
 * 事件投递：按订阅关系逐个发送，带签名与超时；失败重试 1 次并记录投递结果。
 * 单个 endpoint 的失败不影响其它 endpoint。
 */
export async function dispatchWebhookEvent(
  event: WebhookEvent,
  payload: Record<string, unknown>,
): Promise<void> {
  try {
    const rows = await db.select().from(webhookEndpoints).where(eq(webhookEndpoints.status, "active"));
    const targets = rows.filter((row) => {
      const events = Array.isArray(row.events) ? (row.events as string[]) : [];
      return events.includes(event);
    });

    await Promise.all(
      targets.map(async (endpoint) => {
        const body = JSON.stringify({ event, timestamp: new Date().toISOString(), data: payload });
        const secret = endpoint.secret.trim();
        if (secret.length < WEBHOOK_SECRET_MIN_LENGTH) {
          const now = new Date();
          const message = "未配置有效签名密钥，已跳过投递";
          await db.insert(webhookDeliveries).values({
            endpointId: endpoint.id,
            event,
            payload,
            status: "failed",
            attempts: 0,
            responseStatus: 0,
            message,
            durationMs: 0,
          });
          await db
            .update(webhookEndpoints)
            .set({
              lastStatus: "failed",
              lastMessage: message,
              lastTriggeredAt: now,
              failureCount: endpoint.failureCount + 1,
              updateTime: now,
            })
            .where(eq(webhookEndpoints.id, endpoint.id));
          return;
        }
        const signature = webhookSignature(secret, body);
        let attempts = 0;
        let responseStatus = 0;
        let message = "";
        let ok = false;
        const startedAt = Date.now();

        while (attempts < 2 && !ok) {
          attempts += 1;
          try {
            const response = await fetch(endpoint.url, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Manju-Event": event,
                "X-Manju-Signature": `sha256=${signature}`,
              },
              body,
              signal: AbortSignal.timeout(6000),
            });
            responseStatus = response.status;
            ok = response.ok;
            message = ok ? "ok" : `HTTP ${response.status}`;
          } catch (error) {
            message = error instanceof Error ? error.message : "投递失败";
          }
        }

        const now = new Date();
        await db.insert(webhookDeliveries).values({
          endpointId: endpoint.id,
          event,
          payload,
          status: ok ? "success" : "failed",
          attempts,
          responseStatus,
          message: message.slice(0, 500),
          durationMs: Date.now() - startedAt,
        });

        await db
          .update(webhookEndpoints)
          .set({
            lastStatus: ok ? "success" : "failed",
            lastMessage: message.slice(0, 500),
            lastTriggeredAt: now,
            failureCount: ok ? 0 : endpoint.failureCount + 1,
            updateTime: now,
          })
          .where(eq(webhookEndpoints.id, endpoint.id));
      }),
    );
  } catch {
    // Webhook 失败不阻塞主流程
  }
}

export async function listApiRequestLogs(options: {
  clientId?: number;
  methodKey?: string;
  apiConfigId?: number;
  days: number;
  page: number;
  pageSize: number;
}) {
  const conditions = [gte(apiRequestLogs.createTime, new Date(Date.now() - Math.min(Math.max(options.days, 1), 90) * 86_400_000))];
  if (options.clientId) conditions.push(eq(apiRequestLogs.clientId, options.clientId));
  if (options.methodKey?.trim()) {
    conditions.push(eq(apiRequestLogs.methodKey, options.methodKey.trim()));
  }
  if (options.apiConfigId) conditions.push(eq(apiRequestLogs.apiConfigId, options.apiConfigId));
  const where = and(...conditions);
  const page = Math.max(1, options.page);
  const pageSize = Math.min(100, Math.max(1, options.pageSize));

  const [rows, totals] = await Promise.all([
    db
      .select()
      .from(apiRequestLogs)
      .where(where)
      .orderBy(desc(apiRequestLogs.createTime))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ value: sql<number>`count(*)::int` }).from(apiRequestLogs).where(where),
  ]);

  const configIds = [
    ...new Set(
      rows
        .map((row) => row.apiConfigId)
        .filter((id): id is number => typeof id === "number" && id > 0),
    ),
  ];
  const configRows = configIds.length
    ? await db
        .select({ id: apiConfigs.id, name: apiConfigs.name, provider: apiConfigs.provider })
        .from(apiConfigs)
        .where(inArray(apiConfigs.id, configIds))
    : [];
  const configById = new Map(configRows.map((row) => [row.id, row]));

  return {
    items: rows.map((row) => {
      const config = row.apiConfigId ? configById.get(row.apiConfigId) : undefined;
      return {
        id: row.id,
        clientId: row.clientId,
        method: row.method,
        path: row.path,
        statusCode: row.statusCode,
        latencyMs: row.latencyMs,
        ip: row.ip,
        message: row.message,
        methodKey: row.methodKey,
        apiConfigId: row.apiConfigId ?? null,
        apiConfigProvider: config?.provider ?? "",
        apiConfigName: config?.name ?? "",
        apiVendor: config ? vendorLabelForProvider(config.provider) : "",
        createTime: row.createTime.toISOString(),
      };
    }),
    total: Number(totals[0]?.value ?? 0),
    page,
    pageSize,
  };
}
