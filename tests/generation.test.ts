import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { deleteGenerationRecord, getGenerationStatus, listGenerationRecords } from "@/server/creations";
import { db } from "@/server/db";
import { aiTasks, users } from "@/server/db/schema";

import { TestContext } from "./helpers";

const ctx = new TestContext();

let owner: typeof users.$inferSelect;
let stranger: typeof users.$inferSelect;

beforeAll(async () => {
  owner = await ctx.createUser("gen_owner");
  stranger = await ctx.createUser("gen_stranger");
}, 60_000);

afterAll(async () => {
  await ctx.cleanup();
});

// createGeneration 在配置了图片/视频接口时会调用外部服务商，测试库共用真实配置，
// 因此占位链路直接构造 provider=local 的记录，避免向外部模型发请求。
async function createLocalRecord(
  userId: number,
  type: "video" | "image",
  prompt: string,
): Promise<typeof aiTasks.$inferSelect> {
  const [row] = await db
    .insert(aiTasks)
    .values({
      userId,
      type,
      provider: "local",
      state: "running",
      progress: 5,
      prompt,
      options: {},
      referenceUrls: [],
      message: "本地任务已创建",
    })
    .returning();
  if (!row) throw new Error("创建生成任务失败");
  return row;
}

async function backdate(id: number, ms: number): Promise<void> {
  await db
    .update(aiTasks)
    .set({ createTime: new Date(Date.now() - ms) })
    .where(eq(aiTasks.id, id));
}

describe("生成任务占位链路", () => {
  it("创建任务后为 running，超过结算阈值后返回成功与占位图", async () => {
    const created = await createLocalRecord(owner.id, "image", "商业短视频封面");
    expect(created.state).toBe("running");
    expect(created.progress).toBe(5);
    expect(created.provider).toBe("local");

    await backdate(created.id, 9_000);

    const status = await getGenerationStatus(owner.id, "image", String(created.id));
    const assets = status.assets as Array<{ url: string; mime?: string; file_name?: string }>;
    expect(status.state).toBe("succeeded");
    expect(status.progress).toBe(100);
    expect(assets).toHaveLength(1);
    expect(assets[0]).toMatchObject({ mime: "image/jpeg", file_name: "local-image.jpg" });
    expect(assets[0].url).toContain(encodeURIComponent("商业短视频封面"));
  });

  it("视频任务成功后不产出占位资源，并返回接入提示", async () => {
    const created = await createLocalRecord(owner.id, "video", "产品演示");
    await backdate(created.id, 9_000);

    const status = await getGenerationStatus(owner.id, "video", String(created.id));
    expect(status.state).toBe("succeeded");
    expect(status.assets).toEqual([]);
    expect(status.message).toContain("未接入外部模型");
  });

  it("他人无法读取该任务", async () => {
    const created = await createLocalRecord(owner.id, "image", "隐私任务");
    await expect(getGenerationStatus(stranger.id, "image", String(created.id))).rejects.toThrow(
      "生成任务不存在",
    );
  });

  it("列表记录带出实际命中的上游渠道字段", async () => {
    const created = await createLocalRecord(owner.id, "image", "渠道归因");
    const page = await listGenerationRecords(owner.id, 1, 50);
    const row = (page.list as Array<Record<string, unknown>>).find((item) => item.id === created.id);
    expect(row).toMatchObject({
      provider: "local",
      api_vendor: "本地模拟",
      api_config_name: "",
      api_config_id: null,
    });
  });

  it("删除后任务不可再查询", async () => {
    const created = await createLocalRecord(owner.id, "image", "待删除");
    await deleteGenerationRecord(owner.id, created.id);

    const rows = await db
      .select({ id: aiTasks.id })
      .from(aiTasks)
      .where(eq(aiTasks.id, created.id));
    expect(rows).toHaveLength(0);

    await expect(getGenerationStatus(owner.id, "image", String(created.id))).rejects.toThrow(
      "生成任务不存在",
    );
  });
});
