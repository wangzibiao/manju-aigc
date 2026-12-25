import { and, eq, inArray, sql } from "drizzle-orm";

import { db } from "@/server/db";
import { modelCalls, runs, siteSettings } from "@/server/db/schema";
import { PlatformError } from "@/server/platform-error";
import type { SceneConfig } from "@/server/ai";
import { evaluateCost, readCostPricing, type CostUsage } from "@/server/cost-pricing";

/**
 * LLM/视觉/ASR 与链接解析的能力网关台账：
 * - 每次调用写 model_calls，并把成本累加到 runs.actual_cost；
 * - 调用前按后台配置的单 Run / 单用户日成本上限做护栏。
 */

export type AiCapability = "text.generate" | "vision.analyze" | "asr.transcribe" | "link.parse";

export type SceneUsage = {
  units?: number;
  unitLabel?: string;
  inputTokens?: number;
  outputTokens?: number;
  cacheHitTokens?: number;
  cacheMissTokens?: number;
  images?: number;
  seconds?: number;
  minutes?: number;
  chars?: number;
  resolution?: string;
  at?: Date | number | string;
};

export type SceneCallContext = {
  userId: number;
  capability: AiCapability;
  runId?: number | null;
  stepKey?: string;
  stepId?: number | null;
};

const BUDGET_RUN_KEY = "ai.budget_run_cents";
const BUDGET_DAILY_KEY = "ai.budget_user_daily_cents";
const BUDGET_KEYS = [BUDGET_RUN_KEY, BUDGET_DAILY_KEY];
const CACHE_MS = 10_000;

type BudgetConfig = {
  runCents: number;
  dailyCents: number;
};

let cached: { at: number; config: BudgetConfig } | null = null;

function toAmount(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export async function getAiBudgetConfig(): Promise<BudgetConfig> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.config;

  let config: BudgetConfig = { runCents: 0, dailyCents: 0 };
  try {
    const rows = await db
      .select({ key: siteSettings.key, value: siteSettings.value })
      .from(siteSettings)
      .where(inArray(siteSettings.key, BUDGET_KEYS));
    const map = new Map(rows.map((row) => [row.key, row.value]));
    config = {
      runCents: toAmount(map.get(BUDGET_RUN_KEY)),
      dailyCents: toAmount(map.get(BUDGET_DAILY_KEY)),
    };
  } catch (cause) {
    console.warn(
      `[ai-ledger] 读取预算配置失败，本次不启用护栏：${
        cause instanceof Error ? cause.message : "未知错误"
      }`,
    );
  }
  cached = { at: Date.now(), config };
  return config;
}

export function invalidateAiBudgetConfig(): void {
  cached = null;
}

async function spentOfRun(runId: number): Promise<number> {
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${modelCalls.rawCost}), 0)` })
    .from(modelCalls)
    .where(eq(modelCalls.runId, runId));
  return Number(row?.total ?? 0);
}

async function spentOfUserToday(userId: number): Promise<number> {
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${modelCalls.rawCost}), 0)` })
    .from(modelCalls)
    .where(
      and(
        eq(modelCalls.userId, userId),
        sql`${modelCalls.createTime} >= date_trunc('day', now())`,
      ),
    );
  return Number(row?.total ?? 0);
}

/** 超限直接拒绝调用；返回已花费（元），未启用时返回 0。 */
export async function assertAiBudget(context: SceneCallContext): Promise<void> {
  const config = await getAiBudgetConfig();
  if (config.runCents <= 0 && config.dailyCents <= 0) return;

  if (context.runId && config.runCents > 0) {
    const spent = await spentOfRun(context.runId);
    if (spent >= config.runCents / 100) {
      throw new PlatformError(
        "AI_BUDGET_EXCEEDED",
        `本次运行已达成本上限（¥${(config.runCents / 100).toFixed(2)}），请调高预算后再试`,
        402,
      );
    }
  }

  if (config.dailyCents > 0) {
    const spent = await spentOfUserToday(context.userId);
    if (spent >= config.dailyCents / 100) {
      throw new PlatformError(
        "AI_BUDGET_EXCEEDED",
        `今日模型成本已达上限（¥${(config.dailyCents / 100).toFixed(2)}），请明日再试或联系客服`,
        402,
      );
    }
  }
}

function calledAtOf(usage: SceneUsage): Date {
  if (usage.at instanceof Date && !Number.isNaN(usage.at.getTime())) return usage.at;
  if (usage.at !== undefined) {
    const parsed = new Date(usage.at);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

/** 成本按后台在接口配置 params 里填写的 cost_* 单价计算；未填写则记 0。 */
function evaluateSceneCost(config: SceneConfig, usage: SceneUsage, calledAt: Date) {
  const pricing = readCostPricing(config.params);
  const costUsage: CostUsage = {
    units: usage.units,
    unitLabel: usage.unitLabel,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheHitTokens: usage.cacheHitTokens,
    cacheMissTokens: usage.cacheMissTokens,
    images: usage.images,
    seconds: usage.seconds,
    minutes: usage.minutes,
    chars: usage.chars,
    resolution: usage.resolution,
    at: calledAt,
  };
  return { pricing, evaluation: evaluateCost(pricing, costUsage) };
}

export type RecordSceneCallInput = {
  context: SceneCallContext;
  scene: string;
  config: SceneConfig;
  status: "succeeded" | "failed";
  usage: SceneUsage;
  latencyMs: number;
  error?: string;
};

/** 写 model_calls 并累加 Run 成本；失败只告警，不影响业务调用。 */
export async function recordSceneCall(input: RecordSceneCallInput): Promise<void> {
  const { context, config, usage } = input;
  const tokens = (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);
  const units = tokens > 0 ? tokens : Math.max(0, usage.units ?? 1);
  const unitLabel = tokens > 0 ? "token" : usage.unitLabel || "call";
  const calledAt = calledAtOf(usage);
  const { pricing, evaluation } = evaluateSceneCost(config, usage, calledAt);
  const rawCost = Math.max(0, evaluation.cents) / 100;

  try {
    await db.insert(modelCalls).values({
      userId: context.userId,
      runId: context.runId ?? null,
      runStepId: context.stepId ?? null,
      stepKey: (context.stepKey ?? "").slice(0, 64),
      capability: context.capability,
      provider: config.provider.slice(0, 64),
      model: config.model.slice(0, 128),
      status: input.status,
      units,
      unitLabel,
      rawCost: rawCost.toFixed(6),
      latencyMs: Math.max(0, Math.round(input.latencyMs)),
      error: (input.error ?? "").slice(0, 4_000),
      meta: {
        scene: input.scene,
        config_id: config.id,
        input_tokens: usage.inputTokens ?? 0,
        output_tokens: usage.outputTokens ?? 0,
        cache_hit_tokens: usage.cacheHitTokens ?? evaluation.cacheHitTokens,
        cache_miss_tokens: usage.cacheMissTokens ?? evaluation.cacheMissTokens,
        is_peak: evaluation.isPeak,
        peak_multiplier: evaluation.peakMultiplier,
        called_at: calledAt.toISOString(),
        resolution: usage.resolution ?? "",
        cost_unit: pricing.unit,
      },
    });

    if (context.runId && rawCost > 0) {
      await db
        .update(runs)
        .set({
          actualCost: sql`${runs.actualCost} + ${rawCost.toFixed(6)}::numeric`,
          updateTime: new Date(),
        })
        .where(eq(runs.id, context.runId));
    }
  } catch (cause) {
    console.warn(
      `[ai-ledger] 写入模型调用台账失败：${cause instanceof Error ? cause.message : "未知错误"}`,
    );
  }
}

export type RunCostSummary = {
  calls: number;
  failedCalls: number;
  costCents: number;
  byCapability: Array<{ capability: string; calls: number; costCents: number }>;
};

/** Run 级成本汇总（按能力分组），供后台详情与对账使用。 */
export async function runCostSummary(runId: number): Promise<RunCostSummary> {
  const rows = await db
    .select({
      capability: modelCalls.capability,
      status: modelCalls.status,
      rawCost: modelCalls.rawCost,
    })
    .from(modelCalls)
    .where(eq(modelCalls.runId, runId));

  const map = new Map<string, { calls: number; costCents: number }>();
  let calls = 0;
  let failedCalls = 0;
  for (const row of rows) {
    calls += 1;
    if (row.status === "failed") failedCalls += 1;
    const key = row.capability || "unknown";
    const item = map.get(key) ?? { calls: 0, costCents: 0 };
    item.calls += 1;
    item.costCents += Math.round(Number(row.rawCost ?? 0) * 100);
    map.set(key, item);
  }
  const byCapability = [...map.entries()]
    .map(([capability, item]) => ({ capability, ...item }))
    .sort((a, b) => b.costCents - a.costCents);
  const costCents = byCapability.reduce((sum, item) => sum + item.costCents, 0);
  return { calls, failedCalls, costCents, byCapability };
}
