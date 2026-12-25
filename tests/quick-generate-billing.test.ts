import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "@/server/db";
import { aiTasks, apiConfigs, pointLogs } from "@/server/db/schema";
import {
  createImageNode,
  createImageProject,
  generateProjectImage,
  getImageProject,
} from "@/server/image-projects";
import { adjustUserPoints, findUserById } from "@/server/user-store";

import { TestContext } from "./helpers";

const mockState = vi.hoisted(() => ({
  mode: "succeeded" as "succeeded" | "running",
  assetUrl: "https://mock.local/quick-gen.png",
  resolutions: [] as string[],
  providerTaskId: "mock-quick-task-1",
}));

vi.mock("@/server/providers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/providers")>();
  return {
    ...actual,
    submitGenerate: vi.fn(async (_channel: unknown, input?: { resolution?: string }) => {
      if (input?.resolution) mockState.resolutions.push(input.resolution);
      if (mockState.mode === "succeeded") {
        return {
          status: "succeeded" as const,
          providerTaskId: "",
          progress: 100 as const,
          assets: [{ url: mockState.assetUrl, mime: "image/png", file_name: "quick-gen.png" }],
          message: "mock quick generate ok",
        };
      }
      return {
        status: "running" as const,
        providerTaskId: mockState.providerTaskId,
        progress: 20,
        assets: [],
        message: "mock quick generate running",
      };
    }),
    pollGenerate: vi.fn(async () => ({
      status: "succeeded" as const,
      progress: 100 as const,
      assets: [{ url: mockState.assetUrl, mime: "image/png", file_name: "quick-gen.png" }],
      message: "mock quick generate done",
    })),
  };
});

const ctx = new TestContext();
const configIds: number[] = [];

async function createActor(label: string, points = 100) {
  const user = await ctx.createUser(label);
  await adjustUserPoints({
    userId: user.id,
    points,
    scene: "test_topup",
    remark: "快捷生成测试预置点数",
  });
  return user;
}

async function balanceOf(userId: number): Promise<number> {
  return (await findUserById(userId))?.points ?? 0;
}

beforeAll(async () => {
  const [row] = await db
    .insert(apiConfigs)
    .values({
      name: ctx.name("quick_img"),
      provider: ctx.name("prov_quick"),
      baseUrl: "https://mock.local",
      apiKey: "test-key",
      model: `mock-quick-${ctx.suffix}`,
      status: 1,
      config: {
        scene: "image_generate",
        priority: -999,
        params: { poll_path: "/v1/tasks/{id}" },
      },
    })
    .returning();
  if (!row) throw new Error("创建快捷生成临时通道失败");
  configIds.push(row.id);
}, 60_000);

beforeEach(() => {
  mockState.mode = "succeeded";
  mockState.resolutions = [];
});

afterAll(async () => {
  if (configIds.length) {
    await db.delete(apiConfigs).where(inArray(apiConfigs.id, configIds));
  }
  await ctx.cleanup();
}, 60_000);

describe("画布外快捷生成计费与追溯", () => {
  it("按 2K 档预扣、写入生成节点并建立画布 Run/Step 追踪", async () => {
    const user = await createActor("quick_sync", 100);
    const project = await createImageProject(user.id, `zz_${ctx.suffix}_快捷生成同步`);
    ctx.trackImageProjectId(project.id);
    const promptNode = await createImageNode(user.id, project.id, {
      type: "prompt",
      title: "提示词",
      content: "生成一张商品图",
    });

    const result = await generateProjectImage(user.id, project.id, {
      nodeId: promptNode.id,
      prompt: "生成一张商品图",
      aspectRatio: "1:1",
      resolution: "2k",
    });
    const task = result.generation_task;
    expect(result.generation_node_id).toBeGreaterThan(0);
    expect(mockState.resolutions).toContain("2k");

    const [taskRow] = await db.select().from(aiTasks).where(eq(aiTasks.id, task.id));
    expect(taskRow).toMatchObject({
      state: "succeeded",
      source: "canvas",
      sourceId: String(project.id),
      nodeId: promptNode.id,
      pointsCost: 12,
      pointsCharged: 12,
      pointsRefunded: 0,
    });
    expect(taskRow?.options).toMatchObject({
      resolution: "2k",
      aspect_ratio: "1:1",
      project_id: project.id,
      node_id: promptNode.id,
    });
    expect(await balanceOf(user.id)).toBe(88);

    const logs = await db.select().from(pointLogs).where(eq(pointLogs.userId, user.id));
    const chargeLog = logs.find((log) => log.scene === "ai:image_generate");
    expect(chargeLog).toMatchObject({
      points: -12,
      balance: 88,
      refType: "ai_task",
      refId: String(task.id),
      remark: "快捷生成 · 画布生图消耗",
    });

    const generationNode = result.project.nodes.find(
      (node) => node.id === result.generation_node_id,
    );
    expect(generationNode).toMatchObject({
      type: "generation",
      media_url: mockState.assetUrl,
    });
    expect(generationNode?.meta).toMatchObject({
      generation_id: task.id,
      run_state: "done",
      state: "succeeded",
    });
    expect(generationNode?.meta.output).toMatchObject({ images: [mockState.assetUrl] });
    expect(
      result.project.edges.some(
        (edge) =>
          edge.source_node_id === promptNode.id &&
          edge.target_node_id === result.generation_node_id &&
          edge.label === "生成",
      ),
    ).toBe(true);

    expect(result.project.run).toMatchObject({
      kind: "canvas",
      status: "succeeded",
      output: { node_id: result.generation_node_id, ai_task_id: task.id },
    });
    expect(result.project.steps).toHaveLength(1);
    expect(result.project.steps[0]).toMatchObject({
      stepKind: "generation",
      status: "succeeded",
      aiTaskId: task.id,
    });
    expect(result.project.steps[0]?.inputSnapshot).toMatchObject({
      node_id: result.generation_node_id,
      source: "quick_generate",
      generation_id: task.id,
    });
  }, 90_000);

  it("默认 4K 档异步生成在画布刷新时自动收口 Step 与 Run", async () => {
    const user = await createActor("quick_async", 100);
    const project = await createImageProject(user.id, `zz_${ctx.suffix}_快捷生成异步`);
    ctx.trackImageProjectId(project.id);
    const promptNode = await createImageNode(user.id, project.id, {
      type: "prompt",
      title: "提示词",
      content: "异步生成一张商品图",
    });
    mockState.mode = "running";

    const result = await generateProjectImage(user.id, project.id, {
      nodeId: promptNode.id,
      prompt: "异步生成一张商品图",
      resolution: "4k",
    });
    const task = result.generation_task;
    expect(mockState.resolutions).toContain("4k");
    expect(await balanceOf(user.id)).toBe(80);

    const [taskRow] = await db.select().from(aiTasks).where(eq(aiTasks.id, task.id));
    expect(taskRow).toMatchObject({
      state: "running",
      pointsCost: 20,
      pointsCharged: 20,
      pointsRefunded: 0,
    });
    expect(await balanceOf(user.id)).toBe(80);

    expect(result.project.run).toMatchObject({ kind: "canvas", status: "running" });
    expect(result.project.steps[0]).toMatchObject({
      status: "waiting_async",
      aiTaskId: task.id,
    });
    const pendingNode = result.project.nodes.find(
      (node) => node.id === result.generation_node_id,
    );
    expect(pendingNode?.meta).toMatchObject({ run_state: "running", state: "running" });
    expect(pendingNode?.media_url).toBe("");

    await db
      .update(aiTasks)
      .set({ updateTime: new Date(Date.now() - 10_000) })
      .where(eq(aiTasks.id, task.id));
    const refreshed = await getImageProject(user.id, project.id);

    expect(refreshed.run).toMatchObject({ kind: "canvas", status: "succeeded" });
    expect(refreshed.run?.finishedAt).toBeTruthy();
    expect(refreshed.steps[0]).toMatchObject({
      status: "succeeded",
      aiTaskId: task.id,
    });
    expect(refreshed.steps[0]?.finishedAt).toBeTruthy();
    expect(refreshed.steps[0]?.outputSnapshot).toMatchObject({
      images: [mockState.assetUrl],
    });

    const doneNode = refreshed.nodes.find((node) => node.id === result.generation_node_id);
    expect(doneNode).toMatchObject({
      type: "generation",
      media_url: mockState.assetUrl,
    });
    expect(doneNode?.meta).toMatchObject({
      generation_id: task.id,
      run_state: "done",
      state: "succeeded",
    });
    expect(doneNode?.meta.output).toMatchObject({ images: [mockState.assetUrl] });

    const [settledTask] = await db.select().from(aiTasks).where(eq(aiTasks.id, task.id));
    expect(settledTask).toMatchObject({
      state: "succeeded",
      pointsCost: 20,
      pointsCharged: 20,
      pointsRefunded: 0,
    });
  }, 90_000);
});
