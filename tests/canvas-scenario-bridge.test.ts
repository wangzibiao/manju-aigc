import { asc, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import {
  imageProjectEdges,
  imageProjectNodes,
  runSteps,
  runs,
  scenarioVersions,
} from "@/server/db/schema";
import { createImageProject } from "@/server/image-projects";
import { getCatalogScenario } from "@/server/scenarios/catalog";
import { ensureEcomVisualScenario } from "@/server/scenarios/ecom";
import { approveCanvasScenario, publishCanvasAsScenario } from "@/server/scenarios/publish";
import { stepsConfigOf } from "@/server/scenarios/store";
import { runToCanvas } from "@/server/scenarios/to-canvas";

import { TestContext } from "./helpers";

const ctx = new TestContext();
const adminId = "zz_test_admin";

afterAll(async () => {
  await ctx.cleanup();
});

async function seedSkills() {
  const seed = await ensureEcomVisualScenario({ adminId, suffix: ctx.suffix });
  ctx.trackSkillId(seed.visionSkillId);
  ctx.trackSkillId(seed.copySkillId);
  ctx.trackSkillId(seed.plannerSkillId);
  ctx.trackScenarioId(seed.scenarioId);
  return seed;
}

describe("画布发布为场景", () => {
  it("Skill 节点转成草稿，管理员发布后进入前台目录", async () => {
    const user = await ctx.createUser("canvas_publish");
    const seed = await seedSkills();
    const project = await createImageProject(user.id, "发布模板");
    ctx.trackImageProjectId(project.id);

    const [inputNode] = await db
      .insert(imageProjectNodes)
      .values({
        projectId: project.id,
        type: "upload_image",
        title: "商品图",
        x: 80,
        y: 140,
      })
      .returning();
    const [skillNode] = await db
      .insert(imageProjectNodes)
      .values({
        projectId: project.id,
        type: "llm_text",
        title: "主图文案",
        meta: {
          skill_slug: seed.copySkillSlug,
          skill_version: seed.copyVersion,
          step_key: "copy",
          inputs: {
            productName: "$input.productName",
            image_analysis: "$input.image_analysis",
          },
          output: { text: "运行态输出不应进入模板" },
        },
        x: 440,
        y: 140,
      })
      .returning();
    if (!inputNode || !skillNode) throw new Error("创建画布节点失败");
    await db.insert(imageProjectEdges).values({
      projectId: project.id,
      sourceNodeId: inputNode.id,
      targetNodeId: skillNode.id,
    });

    const result = await publishCanvasAsScenario({
      adminId,
      projectId: project.id,
      slug: ctx.name("canvas_scenario"),
      title: "画布模板场景",
      category: "电商",
    });
    ctx.trackScenarioId(result.scenarioId);
    expect(result.stepCount).toBe(1);

    const [version] = await db
      .select()
      .from(scenarioVersions)
      .where(eq(scenarioVersions.id, result.versionId))
      .limit(1);
    expect(version?.status).toBe("draft");
    expect(version?.presentationMode).toBe("canvas");
    const steps = stepsConfigOf(version!);
    expect(steps[0]?.stepKey).toBe("copy");
    expect(steps[0]?.skillSlug).toBe(seed.copySkillSlug);
    expect(steps[0]?.dependsOn).toEqual([]);
    const canvas = (version?.uiSchema as { canvas?: { nodes?: unknown[]; edges?: unknown[] } })
      ?.canvas;
    expect(canvas?.nodes?.length).toBe(2);
    expect(canvas?.edges?.length).toBe(1);
    expect(JSON.stringify(canvas)).not.toContain("运行态输出不应进入模板");

    expect(await getCatalogScenario(result.scenarioSlug)).toBeNull();

    const approved = await approveCanvasScenario({
      adminId,
      scenarioId: result.scenarioId,
      version: result.version,
    });
    expect(approved.version.status).toBe("published");

    const catalog = await getCatalogScenario(result.scenarioSlug);
    expect(catalog?.inputFields.map((field) => field.name).sort()).toEqual([
      "image_analysis",
      "productName",
    ]);
  }, 120_000);

  it("没有 Skill 节点的画布拒绝发布", async () => {
    const user = await ctx.createUser("canvas_plain");
    const project = await createImageProject(user.id, "纯提示词画布");
    ctx.trackImageProjectId(project.id);
    await db.insert(imageProjectNodes).values({
      projectId: project.id,
      type: "prompt",
      title: "提示词",
      content: "写一段文案",
    });

    await expect(
      publishCanvasAsScenario({
        adminId,
        projectId: project.id,
        slug: ctx.name("canvas_plain"),
        title: "无 Skill 画布",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  }, 120_000);
});

describe("场景结果转画布", () => {
  it("输入与步骤输出转成可继续精调的节点与连线", async () => {
    const user = await ctx.createUser("to_canvas");
    const [run] = await db
      .insert(runs)
      .values({
        userId: user.id,
        kind: "scenario",
        status: "succeeded",
        inputs: { productName: "挂耳咖啡", imageUrl: "https://cdn.test/in.png" },
        output: { title: "一杯挂耳" },
        manifestSnapshot: {
          schemaVersion: 1,
          source: "agent",
          steps: [
            { stepKey: "vision", dependsOn: [] },
            { stepKey: "copy", dependsOn: ["vision"] },
          ],
        },
      })
      .returning();
    if (!run) throw new Error("创建运行失败");
    ctx.trackRunId(run.id);
    await db.insert(runSteps).values([
      {
        runId: run.id,
        stepKey: "vision",
        orderIndex: 0,
        status: "succeeded",
        promptSnapshot: "分析商品图",
        outputSnapshot: { text: "深色包装，香醇口感" },
      },
      {
        runId: run.id,
        stepKey: "copy",
        orderIndex: 1,
        status: "succeeded",
        promptSnapshot: "写主图文案",
        outputSnapshot: { title: "一杯挂耳", images: ["https://cdn.test/out.png"] },
      },
    ]);

    const result = await runToCanvas({
      userId: user.id,
      runId: run.id,
      title: "精调画布",
    });
    ctx.trackImageProjectId(result.projectId);
    expect(result.nodeCount).toBe(6);
    expect(result.edgeCount).toBe(5);

    const nodes = await db
      .select()
      .from(imageProjectNodes)
      .where(eq(imageProjectNodes.projectId, result.projectId))
      .orderBy(asc(imageProjectNodes.id));
    const types = nodes.map((node) => node.type);
    expect(types).toEqual(
      expect.arrayContaining([
        "upload_image",
        "prompt",
        "llm_text",
        "text_preview",
        "image_generate",
        "image_preview",
      ]),
    );
    const imageNode = nodes.find((node) => node.type === "image_generate");
    expect(imageNode?.content).toBe("写主图文案");
    expect(imageNode?.mediaUrl).toBe("https://cdn.test/out.png");
    expect((imageNode?.meta as { output?: { images?: string[] } })?.output?.images).toEqual([
      "https://cdn.test/out.png",
    ]);
  }, 120_000);

  it("空运行结果拒绝导入", async () => {
    const user = await ctx.createUser("to_canvas_empty");
    const [run] = await db
      .insert(runs)
      .values({
        userId: user.id,
        kind: "scenario",
        status: "failed",
        inputs: {},
      })
      .returning();
    if (!run) throw new Error("创建运行失败");
    ctx.trackRunId(run.id);

    await expect(runToCanvas({ userId: user.id, runId: run.id })).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
  }, 120_000);
});
