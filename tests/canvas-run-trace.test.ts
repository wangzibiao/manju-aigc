import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { GET as runDetailRoute } from "@/app/api/front/runs/[id]/route";
import { db } from "@/server/db";
import {
  aiTasks,
  imageProjectEdges,
  imageProjectNodes,
  imageProjects,
  runs,
  runSteps,
  userSessions,
} from "@/server/db/schema";
import { getImageProject } from "@/server/image-projects";
import { getRunDetail } from "@/server/runs";
import { runWorkflow } from "@/server/workflow-runner";

import { TestContext } from "./helpers";

const ctx = new TestContext();

afterAll(async () => {
  await ctx.cleanup();
});

describe("画布运行 Run/Step 追踪", () => {
  it("可执行节点记录 succeeded/skipped Step，并在结束时收口 Run", async () => {
    const user = await ctx.createUser("canvas");
    const [project] = await db
      .insert(imageProjects)
      .values({ userId: user.id, title: "追踪测试" })
      .returning();
    if (!project) throw new Error("创建画布失败");
    ctx.trackImageProjectId(project.id);

    const [merge] = await db
      .insert(imageProjectNodes)
      .values({ projectId: project.id, type: "text_join", title: "合并", content: "hello" })
      .returning();
    const [branch] = await db
      .insert(imageProjectNodes)
      .values({
        projectId: project.id,
        type: "condition",
        title: "判断",
        meta: { operator: "equals", value: "true" },
      })
      .returning();
    const [downstream] = await db
      .insert(imageProjectNodes)
      .values({ projectId: project.id, type: "text_join", title: "分支", content: "branch" })
      .returning();
    if (!merge || !branch || !downstream) throw new Error("创建节点失败");

    await db.insert(imageProjectEdges).values([
      { projectId: project.id, sourceNodeId: merge.id, targetNodeId: branch.id },
      {
        projectId: project.id,
        sourceNodeId: branch.id,
        targetNodeId: downstream.id,
        sourceHandle: "true",
      },
    ]);

    const result = await runWorkflow(user.id, project.id);
    expect(result.executed).toBe(2);
    expect(result.skipped).toBe(1);
    expect(result.failed).toBe(0);

    const runRows = await db.select().from(runs).where(eq(runs.userId, user.id));
    expect(runRows).toHaveLength(1);
    const run = runRows[0]!;
    ctx.trackRunId(run.id);
    expect(result.runId).toBe(run.id);
    expect(run.kind).toBe("canvas");
    expect(run.status).toBe("succeeded");
    expect((run.inputs as { project_id?: number }).project_id).toBe(project.id);

    const detail = await getRunDetail(user.id, run.id);
    expect(detail?.run.status).toBe("succeeded");
    expect(detail?.steps).toHaveLength(3);
    expect(await getRunDetail(user.id + 900_000, run.id)).toBeNull();

    const projectDetail = await getImageProject(user.id, project.id);
    expect(projectDetail.run?.id).toBe(run.id);
    expect(projectDetail.run?.status).toBe("succeeded");
    expect(projectDetail.steps).toHaveLength(3);
    const mergeView = projectDetail.nodes.find((node) => node.id === merge.id);
    expect(mergeView?.meta.run_state).toBe("done");
    expect((mergeView?.meta.output as { text?: string }).text).toBe("hello");
    const downstreamView = projectDetail.nodes.find((node) => node.id === downstream.id);
    expect(downstreamView?.meta.run_state).toBe("skipped");

    const steps = await db.select().from(runSteps).where(eq(runSteps.runId, run.id));
    expect(steps).toHaveLength(3);
    const byKey = new Map(steps.map((step) => [step.stepKey, step]));
    const mergeStep = byKey.get(`${merge.id}:0:0`);
    const branchStep = byKey.get(`${branch.id}:0:0`);
    const downstreamStep = byKey.get(`${downstream.id}:0:0`);
    expect(mergeStep?.status).toBe("succeeded");
    expect(mergeStep?.promptSnapshot).toBe("hello");
    expect((mergeStep?.outputSnapshot as { text?: string }).text).toBe("hello");
    expect(mergeStep?.finishedAt).not.toBeNull();
    expect(branchStep?.status).toBe("succeeded");
    expect((branchStep?.outputSnapshot as { text?: string }).text).toBe("false");
    expect(downstreamStep?.status).toBe("skipped");
    expect(downstreamStep?.error).toContain("已跳过");

    const nodes = await db
      .select()
      .from(imageProjectNodes)
      .where(eq(imageProjectNodes.projectId, project.id));
    const mergeRow = nodes.find((row) => row.id === merge.id);
    const mergeMeta = (mergeRow?.meta ?? {}) as Record<string, unknown>;
    // Phase 3：运行态不再持久化到节点 meta
    expect(mergeMeta.run_id).toBeUndefined();
    expect(mergeMeta.run_step_id).toBeUndefined();
    expect(mergeMeta.run_state).toBeUndefined();
    expect(mergeMeta.output).toBeUndefined();
    // 但运行响应仍从 Step 推导展示状态
    const mergeResult = result.nodes.find((node) => node.id === merge.id);
    expect(mergeResult?.meta.run_state).toBe("done");
    expect((mergeResult?.meta.output as { text?: string }).text).toBe("hello");
  }, 120_000);

  it("Run 详情接口仅返回本人的 Run 与 Step", async () => {
    const owner = await ctx.createUser("run_api");
    const stranger = await ctx.createUser("run_api_other");
    const [project] = await db
      .insert(imageProjects)
      .values({ userId: owner.id, title: "Run 接口测试" })
      .returning();
    if (!project) throw new Error("创建画布失败");
    ctx.trackImageProjectId(project.id);

    const [run] = await db
      .insert(runs)
      .values({
        userId: owner.id,
        kind: "canvas",
        status: "succeeded",
        inputs: { project_id: project.id },
        output: { executed: 1 },
        startedAt: new Date(Date.now() - 3_000),
        finishedAt: new Date(),
      })
      .returning();
    if (!run) throw new Error("创建 Run 失败");
    ctx.trackRunId(run.id);

    await db.insert(runSteps).values({
      runId: run.id,
      stepKey: "1:0:0",
      orderIndex: 1,
      stepKind: "text_join",
      status: "succeeded",
      inputSnapshot: { node_id: 1, title: "合并" },
      outputSnapshot: { text: "ok" },
      startedAt: new Date(Date.now() - 2_000),
      finishedAt: new Date(),
    });

    const ownerToken = `zz_${ctx.suffix}_run_owner`;
    const strangerToken = `zz_${ctx.suffix}_run_other`;
    const expiresAt = new Date(Date.now() + 3_600_000);
    await db.insert(userSessions).values([
      { token: ownerToken, userId: owner.id, expiresAt },
      { token: strangerToken, userId: stranger.id, expiresAt },
    ]);

    const call = (token: string) =>
      runDetailRoute(
        new Request(`http://localhost/api/front/runs/${run.id}`, {
          headers: { "x-user-token": token },
        }),
        { params: Promise.resolve({ id: String(run.id) }) },
      );

    const response = await call(ownerToken);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { run: { id: number; status: string }; steps: Array<{ status: string }> };
    };
    expect(body.data.run.id).toBe(run.id);
    expect(body.data.run.status).toBe("succeeded");
    expect(body.data.steps).toHaveLength(1);
    expect(body.data.steps[0]?.status).toBe("succeeded");

    expect((await call(strangerToken)).status).toBe(404);
    expect((await call("invalid-token")).status).toBe(401);
  }, 60_000);

  it("循环节点生成汇总 Step，详情按 Step 展示输出", async () => {
    const user = await ctx.createUser("canvas_loop");
    const [project] = await db
      .insert(imageProjects)
      .values({ userId: user.id, title: "循环追踪" })
      .returning();
    if (!project) throw new Error("创建画布失败");
    ctx.trackImageProjectId(project.id);

    const [source] = await db
      .insert(imageProjectNodes)
      .values({ projectId: project.id, type: "text_join", title: "源", content: "a\nb" })
      .returning();
    const [loop] = await db
      .insert(imageProjectNodes)
      .values({ projectId: project.id, type: "loop", title: "循环", meta: { count: 2 } })
      .returning();
    const [sink] = await db
      .insert(imageProjectNodes)
      .values({ projectId: project.id, type: "text_join", title: "汇总", content: "x" })
      .returning();
    if (!source || !loop || !sink) throw new Error("创建节点失败");

    await db.insert(imageProjectEdges).values([
      { projectId: project.id, sourceNodeId: source.id, targetNodeId: loop.id },
      { projectId: project.id, sourceNodeId: loop.id, targetNodeId: sink.id },
    ]);

    const result = await runWorkflow(user.id, project.id);
    expect(result.executed).toBe(2);
    expect(result.failed).toBe(0);

    const [run] = await db.select().from(runs).where(eq(runs.userId, user.id));
    if (!run) throw new Error("创建 Run 失败");
    ctx.trackRunId(run.id);

    const steps = await db.select().from(runSteps).where(eq(runSteps.runId, run.id));
    const loopStep = steps.find((step) => step.stepKey === `${loop.id}:0:0`);
    expect(loopStep?.status).toBe("succeeded");
    expect((loopStep?.outputSnapshot as { text?: string }).text).toBe("a\nx\n\nb\nx");

    const detail = await getImageProject(user.id, project.id);
    const loopView = detail.nodes.find((node) => node.id === loop.id);
    expect(loopView?.meta.run_state).toBe("done");
    expect((loopView?.meta.output as { text?: string }).text).toBe("a\nx\n\nb\nx");
    const sinkView = detail.nodes.find((node) => node.id === sink.id);
    expect((sinkView?.meta.output as { text?: string }).text).toBe("b\nx");

    const [sinkRow] = await db
      .select()
      .from(imageProjectNodes)
      .where(eq(imageProjectNodes.id, sink.id));
    expect((sinkRow?.meta as Record<string, unknown>).output).toBeUndefined();
  }, 120_000);

  it("画布轮询发现异步任务终态后回写 Step 并收口 Run", async () => {
    const user = await ctx.createUser("canvas_async");
    const [project] = await db
      .insert(imageProjects)
      .values({ userId: user.id, title: "异步追踪测试" })
      .returning();
    if (!project) throw new Error("创建画布失败");
    ctx.trackImageProjectId(project.id);

    const [run] = await db
      .insert(runs)
      .values({ userId: user.id, kind: "canvas", status: "running", inputs: { project_id: project.id } })
      .returning();
    if (!run) throw new Error("创建 Run 失败");
    ctx.trackRunId(run.id);

    const [task] = await db
      .insert(aiTasks)
      .values({
        userId: user.id,
        type: "image",
        provider: "local",
        providerTaskId: `trace_task_${ctx.suffix}`,
        state: "succeeded",
        assets: [{ url: "https://cdn.test/trace.png" }],
        source: "canvas",
        sourceId: String(project.id),
      })
      .returning();
    if (!task) throw new Error("创建任务失败");

    const [nodeRow] = await db
      .insert(imageProjectNodes)
      .values({
        projectId: project.id,
        type: "image_generate",
        title: "出图",
        mediaUrl: "",
        // Phase 2：只通过 run_steps.ai_task_id 关联异步任务，不再依赖节点 meta 的运行态
        meta: {},
      })
      .returning();
    if (!nodeRow) throw new Error("创建节点失败");

    const [step] = await db
      .insert(runSteps)
      .values({
        runId: run.id,
        stepKey: "1:0:0",
        orderIndex: 1,
        stepKind: "image_generate",
        status: "waiting_async",
        aiTaskId: task.id,
        inputSnapshot: { node_id: nodeRow.id, title: "出图", type: "image_generate" },
      })
      .returning();
    if (!step) throw new Error("创建 Step 失败");

    const projectDetail = await getImageProject(user.id, project.id);
    expect(projectDetail.run?.id).toBe(run.id);
    expect(projectDetail.run?.status).toBe("succeeded");
    expect(projectDetail.steps).toHaveLength(1);
    expect(projectDetail.steps[0]?.status).toBe("succeeded");
    expect(projectDetail.steps[0]?.aiTaskId).toBe(task.id);
    const nodeView = projectDetail.nodes.find((node) => node.type === "image_generate");
    expect(nodeView?.meta.run_state).toBe("done");
    expect((nodeView?.meta.output as { images?: string[] }).images).toEqual([
      "https://cdn.test/trace.png",
    ]);
    expect(nodeView?.media_url).toBe("https://cdn.test/trace.png");
    const [nodeAfter] = await db
      .select()
      .from(imageProjectNodes)
      .where(eq(imageProjectNodes.id, nodeRow.id));
    expect((nodeAfter?.meta as Record<string, unknown>).run_state).toBeUndefined();

    const [stepAfter] = await db.select().from(runSteps).where(eq(runSteps.id, step.id));
    expect(stepAfter?.status).toBe("succeeded");
    expect((stepAfter?.outputSnapshot as { images?: string[] }).images).toEqual([
      "https://cdn.test/trace.png",
    ]);
    const [runAfter] = await db.select().from(runs).where(eq(runs.id, run.id));
    expect(runAfter?.status).toBe("succeeded");
    expect(runAfter?.finishedAt).not.toBeNull();
  }, 120_000);
});
