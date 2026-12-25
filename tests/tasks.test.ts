import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { aiTasks, pointLogs, users } from "@/server/db/schema";
import { cancelTask, enqueueTask } from "@/server/tasks";
import { adjustUserPoints, listPointLogs } from "@/server/user-store";

import { TestContext } from "./helpers";

const ctx = new TestContext();

let owner: typeof users.$inferSelect;

async function balanceOf(userId: number): Promise<number> {
  const [row] = await db.select({ points: users.points }).from(users).where(eq(users.id, userId));
  return row?.points ?? 0;
}

async function tasksOf(userId: number) {
  return db.select().from(aiTasks).where(eq(aiTasks.userId, userId));
}

beforeAll(async () => {
  owner = await ctx.createUser("task_owner");
  await adjustUserPoints({
    userId: owner.id,
    points: 100,
    scene: "test_topup",
    remark: "队列测试预置点数",
  });
}, 60_000);

afterAll(async () => {
  await ctx.cleanup();
});

describe("任务入队与计费", () => {
  // 本机常驻站点的 Worker 会接管真实 provider 的到期任务并退款，计费断言需用 local 隔离。
  it("同一幂等键只建一条任务、只扣一次点数", async () => {
    const input = {
      userId: owner.id,
      type: "image" as const,
      provider: "local",
      prompt: "幂等任务",
      options: {},
      referenceUrls: [],
      idempotencyKey: `idem-${ctx.suffix}`,
      billing: { points: 30, scene: "image_generate", remark: "测试预扣" },
    };

    const first = await enqueueTask(input);
    const second = await enqueueTask(input);

    expect(second.id).toBe(first.id);
    expect(first.state).toBe("queued");
    expect(first.pointsCharged).toBe(30);
    expect(first.providerTaskId).toBe(String(first.id));
    expect(first.options).toMatchObject({ api_vendor: "本地模拟" });
    expect(await balanceOf(owner.id)).toBe(70);

    const logs = await db
      .select()
      .from(pointLogs)
      .where(and(eq(pointLogs.userId, owner.id), eq(pointLogs.refId, String(first.id))));
    expect(logs).toHaveLength(1);
    expect(logs[0].scene).toBe("ai:image_generate");
    expect(logs[0].points).toBe(-30);

    const listed = await listPointLogs(owner.id, "consume", 1, 20);
    const matched = (listed.list as Record<string, unknown>[]).find(
      (item) => item.ref_id === String(first.id),
    );
    expect(matched).toMatchObject({
      ref_type: "ai_task",
      api_vendor: "本地模拟",
      api_config_name: "",
      api_config_id: null,
    });
  });

  it("余额不足时不建任务、不扣点", async () => {
    const before = await tasksOf(owner.id);

    await expect(
      enqueueTask({
        userId: owner.id,
        type: "video",
        provider: "local",
        prompt: "超额任务",
        options: {},
        referenceUrls: [],
        idempotencyKey: `idem-over-${ctx.suffix}`,
        billing: { points: 500, scene: "video_generate" },
      }),
    ).rejects.toThrow("点数余额不足");

    const after = await tasksOf(owner.id);
    expect(after).toHaveLength(before.length);
    expect(await balanceOf(owner.id)).toBe(70);
  });

  it("不同幂等键生成独立任务并各自预扣", async () => {
    const task = await enqueueTask({
      userId: owner.id,
      type: "image",
      provider: "local",
      prompt: "第二单",
      options: {},
      referenceUrls: [],
      idempotencyKey: `idem-2-${ctx.suffix}`,
      billing: { points: 20, scene: "image_generate" },
    });

    expect(task.pointsCharged).toBe(20);
    expect(await balanceOf(owner.id)).toBe(50);
  });

  it("取消任务退回预扣点数，重复取消不重复退款", async () => {
    const task = await enqueueTask({
      userId: owner.id,
      type: "image",
      provider: "local",
      prompt: "取消任务",
      options: {},
      referenceUrls: [],
      idempotencyKey: `idem-cancel-${ctx.suffix}`,
      billing: { points: 20, scene: "image_generate" },
    });
    expect(await balanceOf(owner.id)).toBe(30);

    const canceled = await cancelTask(task.id, owner.id);
    expect(canceled).toMatchObject({ state: "canceled", pointsRefunded: 20 });
    expect(await balanceOf(owner.id)).toBe(50);

    await cancelTask(task.id, owner.id);
    expect(await balanceOf(owner.id)).toBe(50);

    const refunds = await db
      .select()
      .from(pointLogs)
      .where(and(eq(pointLogs.userId, owner.id), eq(pointLogs.refId, String(task.id))));
    expect(refunds.filter((log) => log.scene.startsWith("ai_refund:"))).toHaveLength(1);
  });
});
