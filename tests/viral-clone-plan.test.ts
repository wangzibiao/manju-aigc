import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  GET as getPlanRoute,
  PUT as putPlanRoute,
} from "@/app/api/front/reverse/records/[id]/plan/route";
import type { ViralInsightV1 } from "@/lib/viral-insight";
import { db } from "@/server/db";
import { insights, products, reverseTasks, runs } from "@/server/db/schema";
import { createInsight } from "@/server/insights";
import { createProduct } from "@/server/products";
import { issueUserSession } from "@/server/user-store";
import { VIRAL_CLONE_PLAN_RECIPE } from "@/lib/viral-clone-plan";
import { TestContext } from "./helpers";

const ctx = new TestContext();
const taskIds: number[] = [];
const productIds: number[] = [];
const sourceUrl = "https://example.test/clone-plan-source.mp4";
let ownerId = 0;
let strangerId = 0;
let ownerToken = "";
let strangerToken = "";
let ownerProductId = 0;

function payload(): ViralInsightV1 {
  return {
    type: "source_video",
    source: { platform: "douyin", duration: 6, url: sourceUrl, rights: "reference_only" },
    transcript: [
      { start: 0.2, end: 1.6, text: "先看承重测试" },
      { start: 2.1, end: 3.8, text: "一百二十斤站上去" },
    ],
    shots: [
      {
        index: 1,
        start: 0,
        end: 2,
        shot_size: "近景",
        visual: "主播手持产品",
        text_overlay: "承重 120kg",
        role: "hook",
        emotion: "惊讶",
      },
      {
        index: 2,
        start: 2,
        end: 4.125,
        shot_size: "中景",
        visual: "承重测试",
        text_overlay: "",
        role: "demo",
        emotion: "紧张",
      },
    ],
    structure: ["痛点钩子", "产品露出"],
    style: { palette: "暖色", pace: "快切", music: "鼓点" },
    product_transfer: { keep: ["结构", "节奏"], replace: ["品类", "价格"] },
    risks: ["极限词"],
  };
}

function evidence() {
  return {
    source_url: sourceUrl,
    understood_at: "2026-12-13T00:00:00.000Z",
    transcript_status: "ok",
    transcript_timestamped: true,
    coverage: { shots: 2, processed: 2, ok: 2, degraded: 0, failed: 0 },
    shots: [
      {
        index: 1,
        start: 0,
        end: 2,
        keyframe_url: "https://example.test/frame-1.jpg",
        keyframe_time_sec: 0.5,
        sources: { asr: "ok", vision: "ok", ocr: "ok" },
        status: "ok",
        errors: [],
        ocr_blocks: [],
      },
      {
        index: 2,
        start: 2,
        end: 4.125,
        keyframe_url: "https://example.test/frame-2.jpg",
        keyframe_time_sec: 2.5,
        sources: { asr: "ok", vision: "ok", ocr: "ok" },
        status: "ok",
        errors: [],
        ocr_blocks: [],
      },
    ],
    notes: [],
  };
}

async function createReverseTask(userId: number, url: string) {
  const [row] = await db
    .insert(reverseTasks)
    .values({
      userId,
      platform: "douyin",
      mediaType: "video",
      sourceType: "url",
      sourceUrl: url,
      operation: "video_script_reverse",
      status: "success",
      updateTime: new Date(),
    })
    .returning();
  if (!row) throw new Error("创建解析记录失败");
  taskIds.push(row.id);
  return row;
}

async function getPlan(taskId: number, token: string) {
  return getPlanRoute(
    new Request(`http://localhost/api/front/reverse/records/${taskId}/plan`, {
      headers: { "x-user-token": token },
    }),
    { params: Promise.resolve({ id: String(taskId) }) },
  );
}

async function putPlan(taskId: number, token: string, plan: unknown) {
  return putPlanRoute(
    new Request(`http://localhost/api/front/reverse/records/${taskId}/plan`, {
      method: "PUT",
      headers: { "x-user-token": token, "content-type": "application/json" },
      body: JSON.stringify({ plan }),
    }),
    { params: Promise.resolve({ id: String(taskId) }) },
  );
}

beforeAll(async () => {
  const owner = await ctx.createUser("clone_plan_owner");
  const stranger = await ctx.createUser("clone_plan_stranger");
  ownerId = owner.id;
  strangerId = stranger.id;
  ownerToken = await issueUserSession(ownerId);
  strangerToken = await issueUserSession(strangerId);
  const product = await createProduct(ownerId, {
    title: "折叠承重椅",
    sellingPoints: ["承重 120kg", "一秒收纳"],
  });
  ownerProductId = product.id;
  productIds.push(ownerProductId);
});

afterAll(async () => {
  await db.delete(runs).where(inArray(runs.userId, [ownerId, strangerId]));
  if (productIds.length) {
    await db.delete(products).where(inArray(products.id, productIds));
  }
  if (taskIds.length) {
    await db.delete(reverseTasks).where(inArray(reverseTasks.id, taskIds));
  }
  await ctx.cleanup();
});

describe("爆款复刻改写方案", () => {
  it("没有分镜理解时返回 404", async () => {
    const task = await createReverseTask(ownerId, "https://example.test/no-insight-plan.mp4");
    const response = await getPlan(task.id, ownerToken);
    expect(response.status).toBe(404);
  });

  it("默认方案带出结构保留/替换与逐镜脚本，并只列本人商品", async () => {
    const task = await createReverseTask(ownerId, sourceUrl);
    await createInsight(ownerId, { payload: payload(), evidence: evidence() });

    const response = await getPlan(task.id, ownerToken);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: {
        plan: {
          product_id: number | null;
          keep: string[];
          replace: string[];
          shots: { index: number; script: string; original_narration: string; start: number }[];
        };
        products: { id: number; title: string; selling_points: string[] }[];
        run_id: number | null;
        saved: boolean;
        ready: boolean;
      };
    };
    expect(body.data.plan.keep).toEqual(["结构", "节奏"]);
    expect(body.data.plan.replace).toEqual(["品类", "价格"]);
    expect(body.data.plan.product_id).toBeNull();
    expect(body.data.plan.shots).toHaveLength(2);
    expect(body.data.plan.shots[0]).toMatchObject({
      index: 1,
      script: "",
      original_narration: "先看承重测试",
      start: 0,
    });
    expect(body.data.products.map((item) => item.id)).toContain(ownerProductId);
    expect(body.data.products[0]?.selling_points).toEqual(["承重 120kg", "一秒收纳"]);
    expect(body.data.run_id).toBeNull();
    expect(body.data.saved).toBe(false);
    expect(body.data.ready).toBe(false);
  });

  it("保存与再次保存复用同一条 Run，输入完整落库", async () => {
    const task = await createReverseTask(ownerId, sourceUrl);
    await createInsight(ownerId, { payload: payload(), evidence: evidence() });

    const save = await putPlan(task.id, ownerToken, {
      product_id: ownerProductId,
      keep: ["结构", "节奏", "测试动作"],
      replace: ["品类", "卖点"],
      selling_points: ["承重 120kg", "一秒收纳"],
      notes: "用自家测试动作替换",
      shots: [
        {
          index: 1,
          script: "家里椅子一坐就塌？",
          text_overlay: "承重 120kg",
          role: "hook",
          selling_points: ["承重 120kg"],
          keep: true,
        },
        {
          index: 2,
          script: "一百二十斤站上去也不晃",
          role: "demo",
          selling_points: ["一秒收纳"],
        },
      ],
    });
    expect(save.status).toBe(200);
    const saved = (await save.json()) as {
      data: {
        run_id: number;
        saved: boolean;
        plan: {
          product_id: number;
          notes: string;
          shots: { index: number; script: string; selling_points: string[] }[];
        };
      };
    };
    const runId = saved.data.run_id;
    expect(runId).toBeGreaterThan(0);
    expect(saved.data.saved).toBe(true);
    expect(saved.data.plan.product_id).toBe(ownerProductId);
    expect(saved.data.plan.shots[0]?.script).toBe("家里椅子一坐就塌？");
    expect(saved.data.plan.shots[1]?.selling_points).toEqual(["一秒收纳"]);

    const [row] = await db
      .select()
      .from(runs)
      .where(and(eq(runs.id, runId), eq(runs.userId, ownerId)));
    expect(row).toMatchObject({
      kind: "wizard",
      recipeKey: VIRAL_CLONE_PLAN_RECIPE,
      status: "draft",
      productId: ownerProductId,
    });
    expect((row?.inputs as { plan: { notes: string } }).plan.notes).toBe("用自家测试动作替换");

    const again = await putPlan(task.id, ownerToken, {
      keep: ["结构"],
      replace: ["品类"],
      shots: [{ index: 2, script: "改第二镜" }],
    });
    expect(again.status).toBe(200);
    const againBody = (await again.json()) as { data: { run_id: number } };
    expect(againBody.data.run_id).toBe(runId);
    const rows = await db
      .select({ id: runs.id })
      .from(runs)
      .where(and(eq(runs.userId, ownerId), eq(runs.recipeKey, VIRAL_CLONE_PLAN_RECIPE)));
    expect(rows).toHaveLength(1);

    const load = await getPlan(task.id, ownerToken);
    const loadBody = (await load.json()) as {
      data: { plan: { product_id: number; keep: string[]; shots: { index: number; script: string }[] } };
    };
    expect(loadBody.data.plan.keep).toEqual(["结构"]);
    expect(loadBody.data.plan.product_id).toBe(ownerProductId);
    expect(loadBody.data.plan.shots[1]?.script).toBe("改第二镜");
  });

  it("未知分镜序号返回 400，不写库", async () => {
    const task = await createReverseTask(ownerId, sourceUrl);
    await createInsight(ownerId, { payload: payload(), evidence: evidence() });

    const response = await putPlan(task.id, ownerToken, {
      shots: [{ index: 99, script: "不存在的镜头" }],
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { message: string };
    expect(body.message).toContain("不在原片分镜表");
    const rows = await db
      .select({ id: runs.id })
      .from(runs)
      .where(and(eq(runs.userId, ownerId), eq(runs.recipeKey, VIRAL_CLONE_PLAN_RECIPE)));
    expect(rows).toHaveLength(1);
  });

  it("做用户隔离，匿名 401、他人 404", async () => {
    const task = await createReverseTask(ownerId, sourceUrl);
    await createInsight(ownerId, { payload: payload(), evidence: evidence() });

    const anonymous = await getPlanRoute(
      new Request(`http://localhost/api/front/reverse/records/${task.id}/plan`),
      { params: Promise.resolve({ id: String(task.id) }) },
    );
    expect(anonymous.status).toBe(401);

    expect((await getPlan(task.id, strangerToken)).status).toBe(404);
    expect((await putPlan(task.id, strangerToken, { keep: ["结构"] })).status).toBe(404);
  });

  it("不认识的商品返回 400", async () => {
    const task = await createReverseTask(ownerId, sourceUrl);
    await createInsight(ownerId, { payload: payload(), evidence: evidence() });
    const response = await putPlan(task.id, ownerToken, { product_id: 99999999 });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { message: string };
    expect(body.message).toContain("商品不存在");
    const rows = await db
      .select({ id: insights.id })
      .from(insights)
      .where(and(eq(insights.userId, ownerId), eq(insights.sourceUrl, sourceUrl)));
    expect(rows.length).toBeGreaterThan(0);
  });
});
