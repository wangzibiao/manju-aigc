import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";

import { composeImageGeneration } from "@/server/compose";
import { db } from "@/server/db";
import { aiTasks, runs, runSteps } from "@/server/db/schema";
import { ensureLegacyComposeImageScenario } from "@/server/scenarios/legacy-compose-image";

import { TestContext } from "./helpers";

vi.mock("@/server/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/ai")>();
  return {
    ...actual,
    optionalScene: async (
      scene: string,
      run: (config: Record<string, unknown>) => Promise<unknown>,
    ) => {
      if (scene !== "vision_analyze") return null;
      return run({
        name: "测试视觉模型",
        model: "stub-vision",
        endpoint: "https://stub.local/v1",
        apiKey: "",
      });
    },
    analyzeImageWithVision: async () => ({ raw: "{}", data: { 主体: "米色风衣" } }),
    chatCompletion: async () => "{}",
  };
});

vi.mock("@/server/image", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/image")>();
  return {
    ...actual,
    listImageConfigs: async () => [],
    findImageConfig: async () => null,
  };
});

const ctx = new TestContext();
const adminId = "zz_test_admin";
const userIds: number[] = [];
const previousFlag = process.env.SCENARIO_LEGACY_OPERATIONS;

afterAll(async () => {
  if (userIds.length) {
    await db.delete(aiTasks).where(inArray(aiTasks.userId, userIds));
  }
  if (previousFlag === undefined) {
    delete process.env.SCENARIO_LEGACY_OPERATIONS;
  } else {
    process.env.SCENARIO_LEGACY_OPERATIONS = previousFlag;
  }
  await ctx.cleanup();
});

describe("compose 换装换品场景迁移", () => {
  it("灰度开启时经场景创建异步任务，参考图与参数与旧实现一致", async () => {
    const seed = await ensureLegacyComposeImageScenario({ adminId });
    ctx.trackSkillId(seed.generateSkillId);
    ctx.trackScenarioId(seed.scenarioId);
    const again = await ensureLegacyComposeImageScenario({ adminId });
    expect(again.scenarioId).toBe(seed.scenarioId);

    const user = await ctx.createUser("compose_on");
    await ctx.fundUser(user.id, 8);
    userIds.push(user.id);
    const input = {
      mode: "image_swap" as const,
      prompt: "换成更挺括的版型",
      itemUrl: "https://cdn.test/item.png",
      referenceUrl: "https://cdn.test/ref.png",
      aspectRatio: "1:1",
      resolution: "2k",
      provider: "",
    };

    delete process.env.SCENARIO_LEGACY_OPERATIONS;
    const legacy = await composeImageGeneration(user.id, input);
    expect(legacy.provider).toBe("local");

    process.env.SCENARIO_LEGACY_OPERATIONS = "compose";
    const viaScenario = await composeImageGeneration(user.id, input);

    expect(viaScenario.provider).toBe(legacy.provider);
    expect(viaScenario.prompt).toBe(legacy.prompt);
    expect(viaScenario.reference_urls).toEqual(legacy.reference_urls);
    expect(viaScenario.reference_urls).toEqual([
      "https://cdn.test/ref.png",
      "https://cdn.test/item.png",
    ]);
    expect(viaScenario.state).toBe(legacy.state);
    expect(viaScenario.options.aspect_ratio).toBe("1:1");
    expect(viaScenario.options.resolution).toBe("2k");
    expect(viaScenario.options.scene).toBe("image_swap");
    expect(viaScenario.options.run_step_id).toBeTruthy();

    const runRows = await db.select().from(runs).where(eq(runs.userId, user.id));
    for (const row of runRows) ctx.trackRunId(row.id);
    // 旧链路补建兼容 Run，场景链路另有自己的 Run。
    expect(runRows).toHaveLength(2);
    expect(runRows.some((row) => row.kind === "tool")).toBe(true);
    const run = runRows.find((row) => row.kind === "scenario")!;
    expect(run.kind).toBe("scenario");

    const steps = await db.select().from(runSteps).where(eq(runSteps.runId, run.id));
    const step = steps.find((row) => row.stepKey === "generate");
    expect(step?.status).toBe("waiting_async");
    expect(step?.aiTaskId).toBe(viaScenario.id);

    const [task] = await db.select().from(aiTasks).where(eq(aiTasks.id, viaScenario.id));
    expect(task?.runId).toBe(run.id);
    expect(task?.source).toBe("run");
  }, 120_000);

  it("灰度关闭时走旧实现，并补建兼容 Run 供旧记录反查", async () => {
    const user = await ctx.createUser("compose_off");
    userIds.push(user.id);
    delete process.env.SCENARIO_LEGACY_OPERATIONS;

    const result = await composeImageGeneration(user.id, {
      mode: "item_replace",
      itemUrl: "https://cdn.test/item2.png",
      referenceUrl: "https://cdn.test/ref2.png",
    });

    expect(result.provider).toBe("local");
    const runRows = await db.select().from(runs).where(eq(runs.userId, user.id));
    expect(runRows).toHaveLength(1);
    const run = runRows[0]!;
    ctx.trackRunId(run.id);
    expect(run.kind).toBe("tool");
    const steps = await db.select().from(runSteps).where(eq(runSteps.runId, run.id));
    expect(steps.find((step) => step.stepKey === "generate:image")?.aiTaskId).toBe(result.id);
  }, 90_000);
});
