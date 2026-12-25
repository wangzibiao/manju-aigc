import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { chatCompletion, optionalScene } from "@/server/ai";
import {
  assertAiBudget,
  invalidateAiBudgetConfig,
  runCostSummary,
} from "@/server/ai-ledger";
import { db } from "@/server/db";
import { apiConfigs, modelCalls, runs, siteSettings } from "@/server/db/schema";
import { PlatformError } from "@/server/platform-error";

import { TestContext } from "./helpers";

const ctx = new TestContext();
const budgetKeys = ["ai.budget_run_cents", "ai.budget_user_daily_cents"];
const originalSettings = new Map<string, string>();
let configId = 0;
let server: ReturnType<typeof createServer>;
let base = "";
let scene = "";
let mockUsage: Record<string, number> = { prompt_tokens: 10, completion_tokens: 8 };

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
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ message: { content: "台账测试输出" } }],
        usage: mockUsage,
      }),
    );
    return;
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: { message: "not found" } }));
}

async function createRun(userId: number): Promise<number> {
  const [row] = await db
    .insert(runs)
    .values({
      userId,
      kind: "canvas",
      status: "succeeded",
      inputs: { project_id: 0 },
      startedAt: new Date(),
      finishedAt: new Date(),
    })
    .returning();
  if (!row) throw new Error("创建测试 Run 失败");
  ctx.trackRunId(row.id);
  return row.id;
}

async function saveBudget(runCents: number, dailyCents: number): Promise<void> {
  for (const [key, value] of [
    ["ai.budget_run_cents", String(runCents)],
    ["ai.budget_user_daily_cents", String(dailyCents)],
  ] as const) {
    await db
      .insert(siteSettings)
      .values({ key, value, updateTime: new Date() })
      .onConflictDoUpdate({ target: siteSettings.key, set: { value, updateTime: new Date() } });
  }
  invalidateAiBudgetConfig();
}

beforeAll(async () => {
  server = createServer((req, res) => {
    void handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  scene = ctx.name("ledger_scene");

  const rows = await db
    .select()
    .from(siteSettings)
    .where(inArray(siteSettings.key, budgetKeys));
  rows.forEach((row) => originalSettings.set(row.key, row.value));
  await saveBudget(0, 0);

  const [config] = await db
    .insert(apiConfigs)
    .values({
      name: ctx.name("ledger_config"),
      provider: "mock",
      baseUrl: base,
      apiKey: "test-key",
      model: "mock-chat",
      status: 1,
      config: {
        scene,
        params: {
          input_price_per_1k_cents: 100,
          output_price_per_1k_cents: 200,
        },
      },
    })
    .returning();
  if (!config) throw new Error("创建接口配置失败");
  configId = config.id;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await db.delete(modelCalls).where(inArray(modelCalls.userId, ctxUserIds()));
  if (configId) await db.delete(apiConfigs).where(eq(apiConfigs.id, configId));
  for (const key of budgetKeys) {
    if (originalSettings.has(key)) {
      await db
        .update(siteSettings)
        .set({ value: originalSettings.get(key)!, updateTime: new Date() })
        .where(eq(siteSettings.key, key));
    } else {
      await db.delete(siteSettings).where(eq(siteSettings.key, key));
    }
  }
  invalidateAiBudgetConfig();
  await ctx.cleanup();
});

const createdUserIds: number[] = [];
function ctxUserIds(): number[] {
  return createdUserIds;
}

describe("能力网关台账与预算护栏", () => {
  it("LLM 调用写 model_calls（token 计量）并累加 Run 成本", async () => {
    const user = await ctx.createUser("ai_ledger");
    createdUserIds.push(user.id);
    const runId = await createRun(user.id);

    const text = await optionalScene(
      scene,
      (config, report) =>
        chatCompletion(config, [{ role: "user", content: "你好" }], { onUsage: report }),
      { userId: user.id, runId, stepKey: "text-1", capability: "text.generate" },
    );
    expect(text).toBe("台账测试输出");

    const [call] = await db
      .select()
      .from(modelCalls)
      .where(and(eq(modelCalls.userId, user.id), eq(modelCalls.runId, runId)));
    expect(call).toBeTruthy();
    expect(call.capability).toBe("text.generate");
    expect(call.status).toBe("succeeded");
    expect(call.units).toBe(18);
    expect(call.unitLabel).toBe("token");
    // 10/1000*100 + 8/1000*200 = 2.6 分 = 0.026 元
    expect(Number(call.rawCost)).toBeCloseTo(0.026, 6);

    const [runRow] = await db.select().from(runs).where(eq(runs.id, runId));
    expect(Number(runRow.actualCost)).toBeCloseTo(0.026, 6);

    const summary = await runCostSummary(runId);
    expect(summary.calls).toBe(1);
    expect(summary.costCents).toBe(3);
    expect(summary.byCapability[0]).toEqual({ capability: "text.generate", calls: 1, costCents: 3 });
  }, 60_000);

  it("单 Run 预算超限时拒绝继续调用", async () => {
    const user = await ctx.createUser("ai_budget_run");
    createdUserIds.push(user.id);
    const runId = await createRun(user.id);
    await db.insert(modelCalls).values({
      userId: user.id,
      runId,
      capability: "text.generate",
      provider: "mock",
      model: "mock-chat",
      status: "succeeded",
      rawCost: "0.050000",
    });

    await saveBudget(3, 0);
    await expect(
      assertAiBudget({ userId: user.id, runId, capability: "text.generate" }),
    ).rejects.toMatchObject({ code: "AI_BUDGET_EXCEEDED" });

    await saveBudget(0, 0);
    await expect(
      assertAiBudget({ userId: user.id, runId, capability: "text.generate" }),
    ).resolves.toBeUndefined();
  }, 60_000);

  it("单用户日成本超限时拒绝新的调用", async () => {
    const user = await ctx.createUser("ai_budget_daily");
    createdUserIds.push(user.id);
    const runId = await createRun(user.id);
    await db.insert(modelCalls).values({
      userId: user.id,
      runId,
      capability: "vision.analyze",
      provider: "mock",
      model: "mock-chat",
      status: "succeeded",
      rawCost: "0.020000",
    });

    await saveBudget(0, 1);
    const error = await assertAiBudget({
      userId: user.id,
      runId,
      capability: "vision.analyze",
    }).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(PlatformError);
    expect((error as PlatformError).code).toBe("AI_BUDGET_EXCEEDED");
    expect((error as PlatformError).message).toContain("成本已达上限");

    await saveBudget(0, 0);
  }, 60_000);

  it("DeepSeek 按百万 Token 命中/未命中缓存与峰时倍率写入调用台账", async () => {
    const user = await ctx.createUser("ai_ledger_deepseek");
    createdUserIds.push(user.id);
    const runId = await createRun(user.id);
    await db
      .update(apiConfigs)
      .set({
        config: {
          scene,
          params: {
            cost_unit: "per_1m_tokens",
            input_price_per_1m_cents: 100,
            output_price_per_1m_cents: 400,
            cache_hit_input_price_per_1m_cents: 2,
            cost_peak_multiplier: 2,
            cost_peak_timezone: "Asia/Shanghai",
            cost_peak_weekdays: [1, 2, 3, 4, 5],
            cost_peak_windows: [
              { start: "09:00", end: "12:00" },
              { start: "14:00", end: "18:00" },
            ],
          },
        },
        updateTime: new Date(),
      })
      .where(eq(apiConfigs.id, configId));
    mockUsage = {
      prompt_tokens: 1_000_000,
      completion_tokens: 500_000,
      prompt_cache_hit_tokens: 800_000,
      prompt_cache_miss_tokens: 200_000,
    };

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T02:00:00Z"));
    let text = "";
    try {
      text =
        (await optionalScene(
          scene,
          (config, report) =>
            chatCompletion(config, [{ role: "user", content: "你好" }], { onUsage: report }),
          { userId: user.id, runId, stepKey: "text-cache", capability: "text.generate" },
        )) ?? "";
    } finally {
      vi.useRealTimers();
      mockUsage = { prompt_tokens: 10, completion_tokens: 8 };
    }
    expect(text).toBe("台账测试输出");

    const [call] = await db
      .select()
      .from(modelCalls)
      .where(and(eq(modelCalls.userId, user.id), eq(modelCalls.runId, runId)));
    expect(call).toBeTruthy();
    expect(call.units).toBe(1_500_000);
    // 闲时 221.6 分 × 峰时 2 倍 = 443.2 分 = 4.432 元
    expect(Number(call.rawCost)).toBeCloseTo(4.432, 6);
    const meta = (call.meta ?? {}) as Record<string, unknown>;
    expect(meta).toMatchObject({
      cost_unit: "per_1m_tokens",
      input_tokens: 1_000_000,
      output_tokens: 500_000,
      cache_hit_tokens: 800_000,
      cache_miss_tokens: 200_000,
      is_peak: true,
      peak_multiplier: 2,
      called_at: "2026-12-22T02:00:00.000Z",
    });

    const [runRow] = await db.select().from(runs).where(eq(runs.id, runId));
    expect(Number(runRow.actualCost)).toBeCloseTo(4.432, 6);
  }, 60_000);
});
