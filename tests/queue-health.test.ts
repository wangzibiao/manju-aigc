import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GET as healthCheck } from "@/app/api/health/route";
import { db } from "@/server/db";
import { aiTasks, users } from "@/server/db/schema";
import { enqueueTask } from "@/server/tasks";
import { queueSnapshot } from "@/server/tasks/queue-health";
import { adjustUserPoints } from "@/server/user-store";

import { TestContext } from "./helpers";

const ctx = new TestContext();
let owner: typeof users.$inferSelect;

beforeAll(async () => {
  owner = await ctx.createUser("queue_health");
  await adjustUserPoints({
    userId: owner.id,
    points: 100,
    scene: "test_topup",
    remark: "队列健康测试预置点数",
  });
}, 60_000);

afterAll(async () => {
  await ctx.cleanup();
});

async function enqueueLocal(suffix: string) {
  return enqueueTask({
    userId: owner.id,
    type: "image",
    provider: "local",
    prompt: "队列健康测试",
    options: {},
    referenceUrls: [],
    idempotencyKey: `health-${ctx.suffix}-${suffix}`,
    billing: { points: 1, scene: "image_generate", remark: "队列健康测试" },
  });
}

describe("队列健康与积压告警", () => {
  it("统计排队/执行中数量，排队过久时触发积压", async () => {
    const task = await enqueueLocal("backlog");
    await db
      .update(aiTasks)
      .set({ createTime: new Date(Date.now() - 600_000), updateTime: new Date() })
      .where(eq(aiTasks.id, task.id));

    const snapshot = await queueSnapshot();
    expect(snapshot.queued).toBeGreaterThanOrEqual(1);
    expect(snapshot.oldestQueuedAgeSec).toBeGreaterThanOrEqual(590);
    expect(snapshot.thresholds.oldestSec).toBeGreaterThan(0);
    expect(snapshot.alert).toBe(
      snapshot.queued >= snapshot.thresholds.backlog ||
        snapshot.oldestQueuedAgeSec >= snapshot.thresholds.oldestSec,
    );
  });

  it("执行中任务的过期租约单独计数", async () => {
    const task = await enqueueLocal("stale");
    await db
      .update(aiTasks)
      .set({
        state: "running",
        leaseExpiresAt: new Date(Date.now() - 120_000),
        updateTime: new Date(),
      })
      .where(eq(aiTasks.id, task.id));

    const snapshot = await queueSnapshot();
    expect(snapshot.staleLeases).toBeGreaterThanOrEqual(1);
  });

  it("阈值可由环境变量覆盖", async () => {
    process.env.AI_QUEUE_BACKLOG_WARN = "100000";
    process.env.AI_QUEUE_OLDEST_WARN_SEC = "86400";
    try {
      const snapshot = await queueSnapshot();
      expect(snapshot.thresholds).toEqual({ backlog: 100000, oldestSec: 86400 });
      expect(snapshot.alert).toBe(
        snapshot.queued >= 100000 || snapshot.oldestQueuedAgeSec >= 86400,
      );
    } finally {
      delete process.env.AI_QUEUE_BACKLOG_WARN;
      delete process.env.AI_QUEUE_OLDEST_WARN_SEC;
    }
  });

  it("健康检查接口返回队列快照", async () => {
    const response = await healthCheck();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const body = (await response.json()) as {
      ok: boolean;
      queue: { queued: number; running: number; thresholds: { backlog: number } };
    };
    expect(body.ok).toBe(true);
    expect(typeof body.queue.queued).toBe("number");
    expect(typeof body.queue.running).toBe("number");
    expect(body.queue.thresholds.backlog).toBeGreaterThan(0);
  });
});
