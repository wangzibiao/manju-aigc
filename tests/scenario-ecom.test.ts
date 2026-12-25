import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { runSteps } from "@/server/db/schema";
import { driveRun } from "@/server/runs/drive";
import { getRunSummary } from "@/server/runs/create";
import { ensureEcomVisualScenario } from "@/server/scenarios/ecom";
import { createScenarioRun } from "@/server/scenarios/run";

import { TestContext } from "./helpers";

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

function ecomCallModel(input: { userPrompt: string; systemPrompt: string }) {
  if (input.userPrompt.includes("分析这张商品图片")) {
    return Promise.resolve(JSON.stringify({ text: "深色包装，突出香醇口感" }));
  }
  return Promise.resolve(
    JSON.stringify({ title: "一杯挂耳，唤醒清晨", selling_points: ["香醇", "便捷"] }),
  );
}

describe("电商视觉垂直切片 vision→copy", () => {
  it("种子幂等，并按顺序执行 vision→copy 写回下游输入", async () => {
    const user = await ctx.createUser("ecom_ok");
    await ctx.fundUser(user.id, 20);
    const first = await seed();
    const second = await ensureEcomVisualScenario({ adminId, suffix: ctx.suffix });
    expect(second.scenarioId).toBe(first.scenarioId);
    expect(second.visionVersion).toBe(first.visionVersion);

    const created = await createScenarioRun({
      userId: user.id,
      scenarioSlug: first.scenarioSlug,
      inputs: { imageUrl: "https://cdn.test/p.png", productName: "挂耳咖啡" },
      idempotencyKey: `ecom-${ctx.suffix}-ok`,
    });
    ctx.trackRunId(created.run.id);
    expect(created.steps.map((step) => step.stepKey)).toEqual(["vision", "copy"]);
    expect(created.estimatePoints).toBe(20);

    const summary = await driveRun(user.id, created.run.id, {
      callModel: ecomCallModel,
    });

    expect(summary.status).toBe("succeeded");
    expect(summary.actualPoints).toBe(20);
    expect(summary.steps.map((step) => step.status)).toEqual(["succeeded", "succeeded"]);
    expect(summary.output).toMatchObject({ title: "一杯挂耳，唤醒清晨" });

    const [copyStep] = await db
      .select()
      .from(runSteps)
      .where(and(eq(runSteps.runId, created.run.id), eq(runSteps.stepKey, "copy")))
      .limit(1);
    expect(copyStep?.promptSnapshot).toContain("深色包装，突出香醇口感");
    expect(copyStep?.promptSnapshot).toContain("挂耳咖啡");
  }, 90_000);

  it("相同幂等键返回同一个场景 Run", async () => {
    const user = await ctx.createUser("ecom_idem");
    await ctx.fundUser(user.id, 20);
    const seedInfo = await seed();
    const key = `ecom-${ctx.suffix}-idem`;
    const inputs = { imageUrl: "https://cdn.test/a.png", productName: "茶" };

    const first = await createScenarioRun({
      userId: user.id,
      scenarioSlug: seedInfo.scenarioSlug,
      inputs,
      idempotencyKey: key,
    });
    ctx.trackRunId(first.run.id);
    const second = await createScenarioRun({
      userId: user.id,
      scenarioSlug: seedInfo.scenarioSlug,
      inputs,
      idempotencyKey: key,
    });
    expect(second.run.id).toBe(first.run.id);

    await expect(
      createScenarioRun({
        userId: user.id,
        scenarioSlug: seedInfo.scenarioSlug,
        inputs: { imageUrl: "https://cdn.test/b.png", productName: "茶" },
        idempotencyKey: key,
      }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  }, 90_000);

  it("缺失 $input 引用时步骤与 Run 失败并给出明确错误", async () => {
    const user = await ctx.createUser("ecom_missing");
    await ctx.fundUser(user.id, 20);
    const seedInfo = await seed();

    const created = await createScenarioRun({
      userId: user.id,
      scenarioSlug: seedInfo.scenarioSlug,
      inputs: { productName: "挂耳咖啡" },
      idempotencyKey: `ecom-${ctx.suffix}-missing`,
    });
    ctx.trackRunId(created.run.id);

    const summary = await driveRun(user.id, created.run.id, {
      callModel: ecomCallModel,
    });
    expect(summary.status).toBe("failed");
    expect(summary.error).toContain("$input.imageUrl");
    expect((await getRunSummary(user.id, created.run.id)).steps[0]?.status).toBe("failed");
  }, 90_000);
});
