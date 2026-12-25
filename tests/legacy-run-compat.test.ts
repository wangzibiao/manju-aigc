import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/front/records/[kind]/[id]/run/route";
import { findLegacyRun } from "@/server/compat/legacy-run";
import { createGeneration, createReverseTask, getGenerationStatus } from "@/server/creations";
import { db } from "@/server/db";
import { aiTasks, runSteps, runs, userSessions } from "@/server/db/schema";

import { TestContext } from "./helpers";

vi.mock("@/server/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/ai")>();
  return {
    ...actual,
    // 兼容层测试不调用外部模型：全部场景返回 null，走本地占位/回退结果。
    optionalScene: async () => null,
  };
});

vi.mock("@/server/video", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/video")>();
  return { ...actual, findVideoConfig: async () => null };
});

vi.mock("@/server/image", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/image")>();
  return { ...actual, findImageConfig: async () => null };
});

const ctx = new TestContext();

afterAll(async () => {
  await ctx.cleanup();
});

async function trackUserRuns(userId: number) {
  const rows = await db.select().from(runs).where(eq(runs.userId, userId));
  for (const row of rows) ctx.trackRunId(row.id);
  return rows;
}

describe("旧记录兼容层", () => {
  it("反推任务补建兼容 Run，可按任务 ID 反查", async () => {
    const user = await ctx.createUser("compat_reverse");
    const result = await createReverseTask(user.id, {
      operation: "rewrite",
      sourceType: "text",
      mediaType: "text",
      userContent: "把这段文案改得口语化",
    });
    expect(result.status).toBe("success");

    const runRows = await trackUserRuns(user.id);
    expect(runRows).toHaveLength(1);
    const run = runRows[0]!;
    expect(run.kind).toBe("tool");
    expect(run.status).toBe("succeeded");
    expect(run.recipeKey).toBe("reverse:rewrite");
    expect((run.manifestSnapshot as { legacy?: { kind?: string; id?: number } }).legacy).toEqual({
      kind: "reverse_task",
      id: result.task_id,
    });

    const steps = await db.select().from(runSteps).where(eq(runSteps.runId, run.id));
    expect(steps).toHaveLength(1);
    expect(steps[0]?.stepKey).toBe("reverse");
    expect(steps[0]?.status).toBe("succeeded");

    const found = await findLegacyRun(user.id, "reverse_task", result.task_id);
    expect(found?.id).toBe(run.id);
    expect(found?.status).toBe("succeeded");
    expect(found?.output.task_id).toBe(result.task_id);
  }, 60_000);

  it("生成任务补建兼容 Run，结算后 Run/Step 同步成功", async () => {
    const user = await ctx.createUser("compat_generation");
    const created = await createGeneration(user.id, {
      type: "video",
      prompt: "产品演示视频",
    });
    expect(created.provider).toBe("local");

    const running = await findLegacyRun(user.id, "generation", created.id);
    expect(running?.kind).toBe("tool");
    expect(running?.status).toBe("running");
    expect(running?.finishedAt).toBeNull();

    const tasks = await db.select().from(aiTasks).where(eq(aiTasks.id, created.id));
    expect(tasks[0]?.runId).toBe(running?.id);
    expect(tasks[0]?.source).toBe("tool");

    await trackUserRuns(user.id);
    await db
      .update(aiTasks)
      .set({ createTime: new Date(Date.now() - 9_000) })
      .where(eq(aiTasks.id, created.id));

    const status = await getGenerationStatus(user.id, "video", String(created.id));
    expect(status.state).toBe("succeeded");

    const settled = await findLegacyRun(user.id, "generation", created.id);
    expect(settled?.status).toBe("succeeded");
    expect(settled?.finishedAt).toBeTruthy();
    const steps = await db.select().from(runSteps).where(eq(runSteps.runId, settled!.id));
    expect(steps.find((step) => step.stepKey === "generate:video")?.status).toBe("succeeded");
  }, 60_000);

  it("画布来源的生成任务不补建兼容 Run", async () => {
    const user = await ctx.createUser("compat_canvas");
    const created = await createGeneration(user.id, {
      type: "image",
      prompt: "画布节点出图",
      options: { project_id: 880_001, node_id: 1 },
    });
    expect(created.provider).toBe("local");

    const runRows = await trackUserRuns(user.id);
    expect(runRows).toHaveLength(0);
    expect(await findLegacyRun(user.id, "generation", created.id)).toBeNull();
    const tasks = await db.select().from(aiTasks).where(eq(aiTasks.id, created.id));
    expect(tasks[0]?.source).toBe("canvas");
    expect(tasks[0]?.runId).toBeNull();
  }, 60_000);

  it("只能反查自己的记录，非法或未知 ID 返回 null", async () => {
    const owner = await ctx.createUser("compat_owner");
    const stranger = await ctx.createUser("compat_stranger");
    const result = await createReverseTask(owner.id, {
      operation: "rewrite",
      sourceType: "text",
      mediaType: "text",
      userContent: "换个说法",
    });
    await trackUserRuns(owner.id);

    expect(await findLegacyRun(owner.id, "reverse_task", result.task_id)).not.toBeNull();
    expect(await findLegacyRun(stranger.id, "reverse_task", result.task_id)).toBeNull();
    expect(await findLegacyRun(owner.id, "reverse_task", 0)).toBeNull();
    expect(await findLegacyRun(owner.id, "reverse_task", 9_999_999_999)).toBeNull();
    expect(await findLegacyRun(owner.id, "generation", 9_999_999_999)).toBeNull();
  }, 60_000);

  it("反查接口返回登录校验与记录映射", async () => {
    const user = await ctx.createUser("compat_api");
    const result = await createReverseTask(user.id, {
      operation: "rewrite",
      sourceType: "text",
      mediaType: "text",
      userContent: "按小红书语气改写",
    });
    const [run] = await trackUserRuns(user.id);

    const token = `${ctx.suffix}_compat_sess`;
    await db.insert(userSessions).values({
      token,
      userId: user.id,
      expiresAt: new Date(Date.now() + 3_600_000),
    });

    const authed = (kind: string, id: string) =>
      GET(new Request(`http://local/api/front/records/${kind}/${id}/run`, {
        headers: { "x-user-token": token },
      }), { params: Promise.resolve({ kind, id }) });

    const ok = await authed("reverse", String(result.task_id));
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { data: { run: { id: number; status: string } } };
    expect(body.data.run.id).toBe(run!.id);
    expect(body.data.run.status).toBe("succeeded");

    const noAuth = await GET(
      new Request(`http://local/api/front/records/reverse/${result.task_id}/run`),
      { params: Promise.resolve({ kind: "reverse", id: String(result.task_id) }) },
    );
    expect(noAuth.status).toBe(401);

    const badKind = await authed("unknown", String(result.task_id));
    expect(badKind.status).toBe(400);

    const badId = await authed("reverse", "abc");
    expect(badId.status).toBe(400);

    const missing = await authed("reverse", "9999999999");
    expect(missing.status).toBe(404);
  }, 60_000);
});
