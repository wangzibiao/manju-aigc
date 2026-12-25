import { and, eq } from "drizzle-orm";

import { vendorLabelForProvider } from "@/lib/provider-labels";
import {
  analyzeImageWithVision,
  analyzeVideoFrame,
  chatCompletion,
  parseShareLink,
  transcribeAudioDetailed,
  type ChatMessage,
  type TokenUsage,
} from "@/server/ai";
import { apiError, type ResolvedChannel } from "@/server/api-methods/routing";
import type { ApiMethodItem } from "@/server/api-methods/store";
import { evaluateCost, readCostPricing, type CostUsage } from "@/server/cost-pricing";
import { db } from "@/server/db";
import { aiTasks, modelCalls } from "@/server/db/schema";
import { classifyAiError } from "@/server/providers";
import {
  describeMethodSettlement,
  methodPricingFromRow,
  prechargeMethodPoints,
  settleMethodPoints,
  type MethodPricing,
} from "@/server/method-pricing";
import { synthesizeSpeech, storeSpeech } from "@/server/tts";
import { adjustUserPointsTx } from "@/server/user-store";

type AiTaskRow = typeof aiTasks.$inferSelect;

const SYNC_FAILOVER_RETRYABLE = [
  "network",
  "timeout",
  "rate_limit",
  "upstream",
  "invalid_response",
];

function readText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function readRequiredText(value: unknown, label: string, max: number): string {
  const text = readText(value, max);
  if (!text) throw apiError(`data.${label} 不能为空`);
  return text;
}

function readOptionalNumber(
  value: unknown,
  label: string,
  min: number,
  max: number,
): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw apiError(`${label}必须是 ${min}-${max} 的数字`);
  }
  return parsed;
}

function readHttpUrl(value: unknown, label: string): string {
  const url = readRequiredText(value, label, 2048);
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw apiError(`data.${label} 不是合法的链接`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw apiError(`data.${label} 仅支持 http/https 链接`);
  }
  return url;
}

type PreparedSyncCall = {
  prompt: string;
  inputSummary: Record<string, unknown>;
  successMessage: string;
  /** 调用前已知的用量，用于按计价单位预扣（如 TTS 的字符数）。 */
  estimateUsage?: CostUsage;
  run: (
    channel: ResolvedChannel,
    userId: number,
  ) => Promise<{ result: Record<string, unknown>; assets?: unknown[]; usage?: CostUsage }>;
};

const CALL_USAGE: CostUsage = { units: 1, unitLabel: "call" };

function applyTokenUsage(usage: CostUsage, tokens: TokenUsage): void {
  Object.assign(usage, {
    inputTokens: tokens.inputTokens,
    outputTokens: tokens.outputTokens,
    units: tokens.inputTokens + tokens.outputTokens,
    unitLabel: "token",
    ...(tokens.cacheHitTokens !== undefined ? { cacheHitTokens: tokens.cacheHitTokens } : {}),
    ...(tokens.cacheMissTokens !== undefined ? { cacheMissTokens: tokens.cacheMissTokens } : {}),
  });
}

function prepareSyncCall(method: ApiMethodItem, data: Record<string, unknown>): PreparedSyncCall {
  switch (method.type) {
    case "text": {
      const prompt = readRequiredText(data.prompt, "prompt", 8000);
      const systemPrompt = readText(data.system_prompt ?? data.systemPrompt, 4000);
      const temperature = readOptionalNumber(data.temperature, "temperature", 0, 2);
      const json = data.json === true;
      return {
        prompt,
        inputSummary: { system_prompt: systemPrompt, temperature, json },
        successMessage: "文本生成完成",
        run: async (channel) => {
          const messages: ChatMessage[] = [];
          if (systemPrompt) messages.push({ role: "system", content: systemPrompt });
          messages.push({ role: "user", content: prompt });
          const usage: CostUsage = { ...CALL_USAGE };
          const text = await chatCompletion(channel.config, messages, {
            json,
            temperature,
            onUsage: (tokens) => applyTokenUsage(usage, tokens),
          });
          return { result: { text }, usage };
        },
      };
    }
    case "link_parse": {
      const url = readHttpUrl(data.url, "url");
      return {
        prompt: url,
        inputSummary: { url },
        successMessage: "链接解析完成",
        run: async (channel) => {
          const parsed = await parseShareLink(channel.config, url);
          return {
            result: parsed as unknown as Record<string, unknown>,
            usage: { ...CALL_USAGE, seconds: parsed.duration || 0 },
          };
        },
      };
    }
    case "vision": {
      const imageUrl = readRequiredText(data.image_url ?? data.imageUrl, "image_url", 2048);
      const modeRaw = readText(data.mode, 16) || "image";
      if (modeRaw !== "image" && modeRaw !== "frame") {
        throw apiError("data.mode 仅支持 image 或 frame");
      }
      return {
        prompt: imageUrl,
        inputSummary: { image_url: imageUrl, mode: modeRaw },
        successMessage: "视觉理解完成",
        run: async (channel) => {
          const usage: CostUsage = { ...CALL_USAGE };
          const onUsage = (tokens: TokenUsage) => applyTokenUsage(usage, tokens);
          const analyzed =
            modeRaw === "frame"
              ? await analyzeVideoFrame(channel.config, imageUrl, onUsage)
              : await analyzeImageWithVision(channel.config, imageUrl, onUsage);
          return {
            result: { raw: analyzed.raw, data: analyzed.data },
            usage,
          };
        },
      };
    }
    case "asr": {
      const fileUrl = readRequiredText(data.file_url ?? data.fileUrl, "file_url", 2048);
      return {
        prompt: fileUrl,
        inputSummary: { file_url: fileUrl },
        successMessage: "音频转写完成",
        run: async (channel) => {
          const transcript = await transcribeAudioDetailed(channel.config, fileUrl);
          const segments = transcript.segments ?? [];
          const seconds = segments.reduce(
            (max, item) => Math.max(max, Number(item.end_sec) || 0),
            0,
          );
          return {
            result: {
              text: transcript.text,
              segments,
            },
            usage: {
              units: Math.round(seconds) || 0,
              unitLabel: "second",
              seconds,
            },
          };
        },
      };
    }
    case "tts": {
      const text = readRequiredText(data.text, "text", 5000);
      const voice = readText(data.voice, 64);
      const speed = readOptionalNumber(data.speed, "speed", 0.5, 2);
      const chars = text.replace(/\s+/g, "").length;
      return {
        prompt: text,
        inputSummary: { voice, speed },
        successMessage: "语音合成完成",
        estimateUsage: { units: chars, unitLabel: "char", chars },
        run: async (channel, userId) => {
          const speech = await synthesizeSpeech({
            config: channel.config,
            text,
            voice: voice || undefined,
            speed,
          });
          const audioUrl = await storeSpeech(userId, speech.buffer, speech.mime, 0);
          return {
            result: {
              audio_url: audioUrl,
              voice: speech.voice,
              mime: speech.mime,
            },
            assets: [{ url: audioUrl, mime: speech.mime, file_name: "speech" }],
            usage: { units: chars, unitLabel: "char", chars },
          };
        },
      };
    }
    default:
      throw apiError(`接口方法类型「${method.type}」不支持同步调用`);
  }
}

function optionsOf(row: AiTaskRow): Record<string, unknown> {
  return (row.options ?? {}) as Record<string, unknown>;
}

async function findIdempotentTask(
  userId: number,
  idempotencyKey: string,
): Promise<AiTaskRow | null> {
  const [existing] = await db
    .select()
    .from(aiTasks)
    .where(and(eq(aiTasks.userId, userId), eq(aiTasks.idempotencyKey, idempotencyKey)))
    .limit(1);
  return existing ?? null;
}

function assertIdempotentMethod(task: AiTaskRow, method: ApiMethodItem): void {
  const options = optionsOf(task);
  const existingKey = typeof options.api_method_key === "string" ? options.api_method_key : "";
  if (existingKey && existingKey !== method.key) {
    throw apiError("idempotency_key 已被其他接口方法使用", 409);
  }
}

async function createSyncTaskRow(input: {
  userId: number;
  clientId: number;
  method: ApiMethodItem;
  channel: ResolvedChannel;
  channels: ResolvedChannel[];
  prompt: string;
  inputSummary: Record<string, unknown>;
  idempotencyKey: string;
  points: number;
  billingSnapshot: { pricing: MethodPricing; usage: CostUsage; at: string };
}): Promise<AiTaskRow> {
  const { userId, clientId, method, channel, channels, prompt, inputSummary, points } = input;
  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(aiTasks)
      .values({
        userId,
        type: method.type,
        provider: channel.provider,
        providerTaskId: "",
        state: "running",
        progress: 30,
        prompt,
        options: {
          api_method_key: method.key,
          api_config_id: channel.apiConfigId,
          api_config_name: channel.config.name,
          api_vendor: vendorLabelForProvider(channel.provider),
          route_config_ids: channels.map((item) => item.apiConfigId),
          input: inputSummary,
          billing_snapshot: { ...input.billingSnapshot, prechargedPoints: points },
        },
        referenceUrls: [],
        source: "openapi",
        sourceId: String(clientId),
        apiConfigId: channel.apiConfigId,
        protocol: channel.protocol,
        model: channel.model,
        message: "同步调用中",
        deadlineAt: new Date(Date.now() + 10 * 60_000),
        idempotencyKey: input.idempotencyKey,
        pointsCost: points,
        nextPollAt: null,
      })
      .returning();
    if (!created) throw new Error("创建同步调用记录失败");

    let charged = 0;
    if (points > 0) {
      await adjustUserPointsTx(tx, {
        userId,
        points: -points,
        scene: `ai:${method.key}`,
        refType: "ai_task",
        refId: String(created.id),
        remark: `开放接口 · ${method.name}`,
      });
      charged = points;
    }
    const [updated] = await tx
      .update(aiTasks)
      .set({ pointsCharged: charged, updateTime: new Date() })
      .where(eq(aiTasks.id, created.id))
      .returning();
    return updated ?? created;
  });
}

async function switchSyncTaskConfig(
  task: AiTaskRow,
  channel: ResolvedChannel,
): Promise<AiTaskRow> {
  const [updated] = await db
    .update(aiTasks)
    .set({
      apiConfigId: channel.apiConfigId,
      provider: channel.provider,
      protocol: channel.protocol,
      model: channel.model,
      options: {
        ...optionsOf(task),
        api_config_id: channel.apiConfigId,
        api_config_name: channel.config.name,
        api_vendor: vendorLabelForProvider(channel.provider),
      },
      message: "主渠道不可用，已切换备用渠道",
      updateTime: new Date(),
    })
    .where(eq(aiTasks.id, task.id))
    .returning();
  return updated ?? task;
}

async function completeSyncTask(input: {
  task: AiTaskRow;
  userId: number;
  method: ApiMethodItem;
  channel: ResolvedChannel;
  result: Record<string, unknown>;
  assets: unknown[];
  usage: CostUsage;
  message: string;
  latencyMs: number;
}): Promise<AiTaskRow> {
  const { task, userId, method, channel, result, assets, usage, message, latencyMs } = input;
  const units = Math.max(0, Math.round(Number(usage.units) || 1));
  const unitLabel = usage.unitLabel || "call";
  const pricing = readCostPricing(channel.config.params);
  const calledAtRaw =
    usage.at instanceof Date
      ? usage.at
      : usage.at !== undefined
        ? new Date(usage.at)
        : new Date();
  const calledAt = Number.isNaN(calledAtRaw.getTime()) ? new Date() : calledAtRaw;
  const evaluation = evaluateCost(pricing, { ...usage, at: calledAt });
  const rawCost = (Math.max(0, evaluation.cents) / 100).toFixed(6);

  const snapshot = optionsOf(task).billing_snapshot as
    | { pricing?: MethodPricing; usage?: CostUsage; at?: string; prechargedPoints?: number }
    | undefined;
  const billingPricing =
    snapshot?.pricing && typeof snapshot.pricing === "object"
      ? snapshot.pricing
      : methodPricingFromRow(method);
  const prechargedPoints = task.pointsCharged;
  let finalPoints = prechargedPoints;
  let refundPoints = 0;
  let settleDetail = "";
  if (prechargedPoints > 0) {
    const mergedUsage: CostUsage = { ...(snapshot?.usage ?? {}), ...usage };
    const settleAt = snapshot?.at ? new Date(snapshot.at) : task.createTime;
    const calculation = settleMethodPoints({
      pricing: billingPricing,
      usage: mergedUsage,
      at: Number.isNaN(settleAt.getTime()) ? task.createTime : settleAt,
      prechargedPoints,
    });
    finalPoints = Math.min(prechargedPoints, calculation.points);
    refundPoints = Math.max(0, prechargedPoints - finalPoints);
    settleDetail = describeMethodSettlement(calculation, prechargedPoints);
  }

  return db.transaction(async (tx) => {
    let refunded = task.pointsRefunded;
    if (refundPoints > 0 && refunded === 0) {
      await adjustUserPointsTx(tx, {
        userId,
        points: refundPoints,
        scene: `ai_refund:${method.key}`,
        refType: "ai_task",
        refId: String(task.id),
        remark: `开放接口 · ${method.name} · ${settleDetail}`,
        entryType: "refund",
        idempotencyKey: `opensr_${task.id}`,
      });
      refunded = refundPoints;
    }
    const [updated] = await tx
      .update(aiTasks)
      .set({
        state: "succeeded",
        progress: 100,
        assets,
        options: {
          ...optionsOf(task),
          result,
          billing_settlement: {
            precharged_points: prechargedPoints,
            final_points: finalPoints,
            refunded_points: refunded,
          },
        },
        message,
        error: "",
        errorKind: "",
        units,
        unitLabel,
        upstreamCost: rawCost,
        pointsRefunded: refunded,
        finishedAt: new Date(),
        nextPollAt: null,
        updateTime: new Date(),
      })
      .where(eq(aiTasks.id, task.id))
      .returning();
    if (!updated) throw new Error("更新同步调用记录失败");
    await tx.insert(modelCalls).values({
      userId,
      runId: null,
      stepKey: "openapi",
      capability: method.capability,
      provider: channel.provider,
      model: channel.model,
      status: "succeeded",
      units,
      unitLabel,
      rawCost,
      latencyMs,
      requestHash: updated.idempotencyKey,
      error: "",
      meta: {
        task_id: updated.id,
        api_method_key: method.key,
        api_config_id: channel.apiConfigId,
        api_config_name: channel.config.name,
        api_vendor: vendorLabelForProvider(channel.provider),
        protocol: channel.protocol,
        cost_unit: pricing.unit,
        input_tokens: usage.inputTokens ?? 0,
        output_tokens: usage.outputTokens ?? 0,
        cache_hit_tokens: usage.cacheHitTokens ?? evaluation.cacheHitTokens,
        cache_miss_tokens: usage.cacheMissTokens ?? evaluation.cacheMissTokens,
        is_peak: evaluation.isPeak,
        peak_multiplier: evaluation.peakMultiplier,
        called_at: calledAt.toISOString(),
        points_precharged: prechargedPoints,
        points_final: finalPoints,
        points_refunded: refunded,
      },
    });
    return updated;
  });
}

async function failSyncTask(input: {
  task: AiTaskRow;
  userId: number;
  method: ApiMethodItem;
  channel: ResolvedChannel;
  message: string;
  errorKind: string;
  latencyMs: number;
}): Promise<AiTaskRow> {
  const { task, userId, method, channel, message, errorKind, latencyMs } = input;
  return db.transaction(async (tx) => {
    let refunded = task.pointsRefunded;
    if (task.pointsCharged > 0 && task.pointsRefunded === 0) {
      await adjustUserPointsTx(tx, {
        userId,
        points: task.pointsCharged,
        scene: `ai_refund:${task.type}`,
        refType: "ai_task",
        refId: String(task.id),
        remark: "同步调用失败，退回点数",
      });
      refunded = task.pointsCharged;
    }
    const [updated] = await tx
      .update(aiTasks)
      .set({
        state: "failed",
        progress: 100,
        message: "同步调用失败",
        error: message,
        errorKind,
        pointsRefunded: refunded,
        finishedAt: new Date(),
        nextPollAt: null,
        updateTime: new Date(),
      })
      .where(eq(aiTasks.id, task.id))
      .returning();
    if (!updated) throw new Error("更新同步调用记录失败");
    await tx.insert(modelCalls).values({
      userId,
      runId: null,
      stepKey: "openapi",
      capability: method.capability,
      provider: channel.provider,
      model: channel.model,
      status: "failed",
      units: 1,
      unitLabel: "call",
      rawCost: "0",
      latencyMs,
      requestHash: updated.idempotencyKey,
      error: message,
      meta: {
        task_id: updated.id,
        api_method_key: method.key,
        api_config_id: channel.apiConfigId,
        api_config_name: channel.config.name,
        api_vendor: vendorLabelForProvider(channel.provider),
        protocol: channel.protocol,
      },
    });
    return updated;
  });
}

export async function executeSyncOpenApiMethod(input: {
  userId: number;
  clientId: number;
  method: ApiMethodItem;
  data: Record<string, unknown>;
  idempotencyKey: string;
  channels: ResolvedChannel[];
  onChannelUsed?: (configId: number) => void;
}): Promise<AiTaskRow> {
  const { userId, clientId, method, data, idempotencyKey, channels, onChannelUsed } = input;
  const prepared = prepareSyncCall(method, data);
  if (!channels.length) throw apiError("接口方法暂无可用的上游渠道", 503);

  if (idempotencyKey) {
    const existing = await findIdempotentTask(userId, idempotencyKey);
    if (existing) {
      assertIdempotentMethod(existing, method);
      onChannelUsed?.(existing.apiConfigId ?? channels[0].apiConfigId);
      return existing;
    }
  }

  const pricing = methodPricingFromRow(method);
  const baseUsage: CostUsage = { ...(prepared.estimateUsage ?? CALL_USAGE) };
  const chargedAt = new Date();
  const points = prechargeMethodPoints(pricing, baseUsage, chargedAt).points;
  let task: AiTaskRow;
  try {
    task = await createSyncTaskRow({
      userId,
      clientId,
      method,
      channel: channels[0],
      channels,
      prompt: prepared.prompt,
      inputSummary: prepared.inputSummary,
      idempotencyKey,
      points,
      billingSnapshot: { pricing, usage: baseUsage, at: chargedAt.toISOString() },
    });
  } catch (cause) {
    if (idempotencyKey && cause instanceof Error && /duplicate|unique/i.test(cause.message)) {
      const existing = await findIdempotentTask(userId, idempotencyKey);
      if (existing) {
        assertIdempotentMethod(existing, method);
        return existing;
      }
    }
    if (cause instanceof Error && cause.message === "点数余额不足") {
      throw apiError("点数余额不足", 400);
    }
    throw cause;
  }

  const startedAt = Date.now();
  let activeChannel = channels[0];
  let result: Record<string, unknown> | null = null;
  let assets: unknown[] = [];
  let usage: CostUsage = { ...CALL_USAGE };
  let lastCause: unknown = null;

  for (let index = 0; index < channels.length; index += 1) {
    const channel = channels[index];
    if (index > 0) {
      task = await switchSyncTaskConfig(task, channel);
    }
    activeChannel = channel;
    onChannelUsed?.(channel.apiConfigId);
    try {
      const outcome = await prepared.run(channel, userId);
      result = outcome.result;
      assets = outcome.assets ?? [];
      usage = outcome.usage ?? { ...CALL_USAGE };
      break;
    } catch (cause) {
      lastCause = cause;
      const kind = classifyAiError(cause);
      const retryable = SYNC_FAILOVER_RETRYABLE.includes(kind);
      if (retryable && index + 1 < channels.length) continue;
      const message = cause instanceof Error ? cause.message : "同步调用失败";
      return failSyncTask({
        task,
        userId,
        method,
        channel: activeChannel,
        message,
        errorKind: kind,
        latencyMs: Math.max(0, Date.now() - startedAt),
      });
    }
  }

  if (!result) {
    const message = lastCause instanceof Error ? lastCause.message : "同步调用失败";
    return failSyncTask({
      task,
      userId,
      method,
      channel: activeChannel,
      message,
      errorKind: lastCause ? classifyAiError(lastCause) : "upstream",
      latencyMs: Math.max(0, Date.now() - startedAt),
    });
  }

  return completeSyncTask({
    task,
    userId,
    method,
    channel: activeChannel,
    result,
    assets,
    usage: { ...usage, at: usage.at ?? new Date(startedAt) },
    message: prepared.successMessage,
    latencyMs: Math.max(0, Date.now() - startedAt),
  });
}
