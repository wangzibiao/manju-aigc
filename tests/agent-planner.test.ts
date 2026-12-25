import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";

import { recallScenarios } from "@/server/agent/catalog";
import { createAgentScenarioRun, planScenario } from "@/server/agent/planner";
import { db } from "@/server/db";
import { runs } from "@/server/db/schema";
import { ensureEcomVisualScenario } from "@/server/scenarios/ecom";

import { TestContext } from "./helpers";

const aiState = vi.hoisted(() => ({ planner: null as string | null }));

vi.mock("@/server/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/ai")>();
  return {
    ...actual,
    optionalScene: async (scene: string) => (scene === "agent_planner" ? aiState.planner : null),
    chatCompletion: async () => "",
  };
});

const ctx = new TestContext();
const adminId = "zz_test_admin";

afterAll(async () => {
  await ctx.cleanup();
});

async function seed() {
  const result = await ensureEcomVisualScenario({ adminId, suffix: ctx.suffix });
  ctx.trackSkillId(result.visionSkillId);
  ctx.trackSkillId(result.copySkillId);
  ctx.trackSkillId(result.plannerSkillId);
  ctx.trackScenarioId(result.scenarioId);
  return result;
}

describe("Agent 目录召回与计划确认", () => {
  it("按意图召回已发布场景并只返回摘要字段", async () => {
    const seedInfo = await seed();
    const candidates = await recallScenarios({
      query: "电商主图视觉规划：分析商品图并写主图文案",
      limit: 5,
    });

    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.length).toBeLessThanOrEqual(5);
    const target = candidates.find((item) => item.slug === seedInfo.scenarioSlug);
    expect(target).toBeTruthy();
    expect(target?.inputFields.map((field) => field.name).sort()).toEqual([
      "imageUrl",
      "productName",
    ]);
    expect(target?.confidence).toBeGreaterThan(0);
  }, 120_000);

  it("模型计划只接受已注册 slug，并合并用户已给出的输入", async () => {
    const seedInfo = await seed();
    aiState.planner = JSON.stringify({
      scenarioSlug: seedInfo.scenarioSlug,
      confidence: 0.88,
      inputs: { productName: "挂耳咖啡" },
    });
    try {
      const plan = await planScenario({
        userId: 1,
        message: "帮我做电商主图视觉规划，分析商品图并写文案",
      });
      expect(plan?.scenarioSlug).toBe(seedInfo.scenarioSlug);
      expect(plan?.requiresConfirmation).toBe(true);
      expect(plan?.confidence).toBeGreaterThanOrEqual(0.5);
      expect(plan?.inputs).toEqual({ productName: "挂耳咖啡" });
      expect(plan?.missingInputs).toEqual(["imageUrl"]);
      expect(plan?.missingLabels).toEqual(["商品图片"]);
    } finally {
      aiState.planner = null;
    }
  }, 120_000);

  it("模型给出无效 slug 时回退目录排序并列出全部缺失输入", async () => {
    const seedInfo = await seed();
    aiState.planner = JSON.stringify({
      scenarioSlug: "not_a_real_scenario",
      confidence: 0.99,
      inputs: { productName: "挂耳咖啡" },
    });
    try {
      const plan = await planScenario({
        userId: 1,
        message: "帮我做电商主图视觉规划，分析商品图并写文案",
      });
      expect(plan?.scenarioSlug).toBe(seedInfo.scenarioSlug);
      expect(plan?.missingInputs).toEqual(["imageUrl", "productName"]);
      expect(plan?.missingLabels).toEqual(["商品图片", "商品名称"]);
    } finally {
      aiState.planner = null;
    }
  }, 120_000);

  it("缺少必填输入时拒绝创建 Agent Run", async () => {
    const user = await ctx.createUser("agent_missing");
    const seedInfo = await seed();

    await expect(
      createAgentScenarioRun({
        userId: user.id,
        scenarioSlug: seedInfo.scenarioSlug,
        inputs: { productName: "挂耳咖啡" },
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  }, 120_000);

  it("确认后创建 Run 并在 manifest 标记 source=agent", async () => {
    const user = await ctx.createUser("agent_ok");
    await ctx.fundUser(user.id, 20);
    const seedInfo = await seed();

    const created = await createAgentScenarioRun({
      userId: user.id,
      scenarioSlug: seedInfo.scenarioSlug,
      inputs: { imageUrl: "https://cdn.test/p.png", productName: "挂耳咖啡" },
      idempotencyKey: `agent-${ctx.suffix}-ok`,
    });
    ctx.trackRunId(created.runId);
    expect(created.estimatePoints).toBe(20);

    const [row] = await db.select().from(runs).where(eq(runs.id, created.runId)).limit(1);
    expect(row?.status).toBe("queued");
    expect(row?.kind).toBe("scenario");
    expect((row?.manifestSnapshot as Record<string, unknown>).source).toBe("agent");
    expect(row?.inputs).toMatchObject({
      imageUrl: "https://cdn.test/p.png",
      productName: "挂耳咖啡",
    });
  }, 120_000);
});
