import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  GET as getKeyframesRoute,
  POST as postKeyframesRoute,
} from "@/app/api/front/reverse/records/[id]/keyframes/route";
import type { ViralInsightV1 } from "@/lib/viral-insight";
import {
  VIRAL_CLONE_KEYFRAME_RECIPE,
  type ViralCloneKeyframeView,
} from "@/lib/viral-clone-keyframes";
import { db } from "@/server/db";
import { insights, products, reverseTasks, runs } from "@/server/db/schema";
import { createInsight } from "@/server/insights";
import { addProductAsset, createProduct } from "@/server/products";
import { issueUserSession } from "@/server/user-store";
import { saveViralClonePlan } from "@/server/viral-clone-plan";
import { TestContext } from "./helpers";

const mockState = vi.hoisted(() => ({
  nextId: 930_001,
  submissions: [] as {
    taskId: number;
    userId: number;
    prompt: string;
    referenceUrls: string[];
    options: Record<string, unknown>;
    billing?: { points: number; scene: string; remark?: string };
  }[],
  statuses: new Map<number, { state: string; assets: { url: string }[] }>(),
}));

vi.mock("@/server/creations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/creations")>();
  return {
    ...actual,
    createGeneration: vi.fn(async (userId: number, input: Record<string, unknown>) => {
      const taskId = mockState.nextId;
      mockState.nextId += 1;
      mockState.submissions.push({
        taskId,
        userId,
        prompt: String(input.prompt ?? ""),
        referenceUrls: Array.isArray(input.referenceUrls) ? (input.referenceUrls as string[]) : [],
        options: (input.options ?? {}) as Record<string, unknown>,
        billing: input.billing as { points: number; scene: string; remark?: string } | undefined,
      });
      mockState.statuses.set(taskId, { state: "running", assets: [] });
      return { id: taskId, state: "running", assets: [] as { url: string }[] };
    }),
    getGenerationStatus: vi.fn(async (_userId: number, _type: string, taskId: string) => {
      return mockState.statuses.get(Number(taskId)) ?? { state: "running", assets: [] };
    }),
  };
});

const ctx = new TestContext();
const taskIds: number[] = [];
const productIds: number[] = [];
const insightIds: number[] = [];
const sourceUrl = "https://example.test/keyframe-source.mp4";
let ownerId = 0;
let strangerId = 0;
let ownerToken = "";
let strangerToken = "";
let productId = 0;
let taskId = 0;
let planRunId = 0;

function payload(url = sourceUrl): ViralInsightV1 {
  return {
    type: "source_video",
    source: { platform: "douyin", duration: 9, url, rights: "reference_only" },
    transcript: [
      { start: 0.2, end: 2.8, text: "先看承重测试" },
      { start: 3.2, end: 5.8, text: "一百二十斤站上去" },
      { start: 6.2, end: 8.8, text: "一秒收纳" },
    ],
    shots: [
      {
        index: 1,
        start: 0,
        end: 3,
        shot_size: "近景",
        visual: "主播手持折叠椅",
        text_overlay: "承重 120kg",
        role: "hook",
        emotion: "惊讶",
      },
      {
        index: 2,
        start: 3,
        end: 6,
        shot_size: "中景",
        visual: "承重测试",
        text_overlay: "",
        role: "demo",
        emotion: "紧张",
      },
      {
        index: 3,
        start: 6,
        end: 9,
        shot_size: "特写",
        visual: "一秒收纳",
        text_overlay: "",
        role: "cta",
        emotion: "轻松",
      },
    ],
    structure: ["痛点钩子", "产品露出", "促单"],
    style: { palette: "暖色", pace: "快切", music: "鼓点" },
    product_transfer: { keep: ["结构", "节奏"], replace: ["品类", "价格"] },
    risks: ["极限词"],
  };
}

function evidence(url = sourceUrl) {
  return {
    source_url: url,
    understood_at: "2026-12-13T00:00:00.000Z",
    transcript_status: "ok",
    transcript_timestamped: true,
    coverage: { shots: 3, processed: 3, ok: 3, degraded: 0, failed: 0 },
    shots: [1, 2, 3].map((index) => ({
      index,
      start: (index - 1) * 3,
      end: index * 3,
      keyframe_url: `https://example.test/frame-${index}.jpg`,
      keyframe_time_sec: (index - 1) * 3 + 0.5,
      sources: { asr: "ok", vision: "ok", ocr: "ok" },
      status: "ok",
      errors: [],
      ocr_blocks: [],
    })),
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

async function getKeys(token: string, id = taskId) {
  return getKeyframesRoute(
    new Request(`http://localhost/api/front/reverse/records/${id}/keyframes`, {
      headers: { "x-user-token": token },
    }),
    { params: Promise.resolve({ id: String(id) }) },
  );
}

async function postKeys(token: string, body: Record<string, unknown>, id = taskId) {
  return postKeyframesRoute(
    new Request(`http://localhost/api/front/reverse/records/${id}/keyframes`, {
      method: "POST",
      headers: { "x-user-token": token, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: String(id) }) },
  );
}

async function keyframeRows(userId = ownerId) {
  return db
    .select()
    .from(runs)
    .where(and(eq(runs.userId, userId), eq(runs.recipeKey, VIRAL_CLONE_KEYFRAME_RECIPE)));
}

beforeAll(async () => {
  const owner = await ctx.createUser("keyframe_owner");
  const stranger = await ctx.createUser("keyframe_stranger");
  ownerId = owner.id;
  strangerId = stranger.id;
  ownerToken = await issueUserSession(ownerId);
  strangerToken = await issueUserSession(strangerId);

  const product = await createProduct(ownerId, {
    title: "折叠承重椅",
    sellingPoints: ["承重 120kg", "一秒收纳"],
  });
  productId = product.id;
  productIds.push(productId);
  await addProductAsset(ownerId, productId, {
    role: "main",
    url: "https://example.test/product-main.jpg",
  });

  const task = await createReverseTask(ownerId, sourceUrl);
  taskId = task.id;
  const insight = await createInsight(ownerId, { payload: payload(), evidence: evidence() });
  insightIds.push(insight.insight.id);
  const plan = await saveViralClonePlan(ownerId, taskId, {
    product_id: productId,
    keep: ["结构", "节奏"],
    replace: ["品类", "价格"],
    selling_points: ["承重 120kg", "一秒收纳"],
    shots: [
      { index: 1, script: "家里椅子一坐就塌？", selling_points: ["承重 120kg"] },
      { index: 2, script: "一百二十斤站上去也不晃", selling_points: ["承重 120kg"] },
      { index: 3, script: "一秒收进沙发缝", selling_points: ["一秒收纳"] },
    ],
  });
  planRunId = plan.run_id ?? 0;
}, 60_000);

beforeEach(async () => {
  await db
    .delete(runs)
    .where(and(eq(runs.userId, ownerId), eq(runs.recipeKey, VIRAL_CLONE_KEYFRAME_RECIPE)));
  mockState.submissions.length = 0;
  mockState.statuses.clear();
});

afterAll(async () => {
  await db.delete(runs).where(inArray(runs.userId, [ownerId, strangerId]));
  if (insightIds.length) await db.delete(insights).where(inArray(insights.id, insightIds));
  if (productIds.length) await db.delete(products).where(inArray(products.id, productIds));
  if (taskIds.length) await db.delete(reverseTasks).where(inArray(reverseTasks.id, taskIds));
  await ctx.cleanup();
}, 60_000);

describe("M3 关键帧生成", () => {
  it("未保存改写方案时返回 409", async () => {
    const task = await createReverseTask(ownerId, "https://example.test/no-plan-keyframes.mp4");
    const insight = await createInsight(ownerId, {
      payload: payload(task.sourceUrl),
      evidence: evidence(task.sourceUrl),
    });
    insightIds.push(insight.insight.id);
    const response = await getKeys(ownerToken, task.id);
    expect(response.status).toBe(409);
    const body = (await response.json()) as { message: string };
    expect(body.message).toContain("保存改写方案");
  });

  it("单镜生成 2 个候选，并带商品参考图与一致性约束", async () => {
    expect(planRunId).toBeGreaterThan(0);
    const response = await postKeys(ownerToken, { action: "generate", shot_index: 1 });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: {
        view: ViralCloneKeyframeView;
        generated_shots: number;
        submitted_tasks: number;
        points: number;
      };
    };
    expect(body.data.generated_shots).toBe(1);
    expect(body.data.submitted_tasks).toBe(2);
    const shot1 = body.data.view.shots.find((shot) => shot.index === 1);
    expect(shot1?.candidates).toHaveLength(2);
    expect(shot1?.status).toBe("generating");
    expect(body.data.view.shots.find((shot) => shot.index === 2)?.candidates).toHaveLength(0);

    expect(mockState.submissions).toHaveLength(2);
    for (const submission of mockState.submissions) {
      expect(submission.referenceUrls).toContain("https://example.test/product-main.jpg");
      expect(submission.prompt).toContain("商品一致性约束");
      expect(submission.prompt).toContain("完全一致");
      expect(submission.options).toMatchObject({
        product_id: productId,
        shot_index: 1,
        aspect_ratio: "9:16",
        count: "1",
      });
      expect(submission.billing?.scene).toBe("image_generate");
    }
    expect(new Set(mockState.submissions.map((item) => item.options.variant))).toEqual(new Set([1, 2]));

    const rows = await keyframeRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ productId, status: "running" });
    expect((rows[0]?.inputs as { plan_run_id: number }).plan_run_id).toBe(planRunId);
  });

  it("改第 3 镜只重生成该镜，前两镜任务保持不变", async () => {
    const first = await postKeys(ownerToken, { action: "generate", missing: true });
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as { data: { view: ViralCloneKeyframeView } };
    expect(mockState.submissions).toHaveLength(6);
    const before = new Map(
      firstBody.data.view.shots.map((shot) => [
        shot.index,
        shot.candidates.map((candidate) => candidate.task_id),
      ]),
    );
    expect(before.get(1)).toHaveLength(2);
    expect(before.get(2)).toHaveLength(2);
    expect(before.get(3)).toHaveLength(2);

    mockState.submissions.length = 0;
    const again = await postKeys(ownerToken, { action: "generate", shot_index: 3, force: true });
    expect(again.status).toBe(200);
    const againBody = (await again.json()) as { data: { view: ViralCloneKeyframeView } };
    expect(mockState.submissions).toHaveLength(2);
    expect(mockState.submissions.map((item) => item.options.shot_index)).toEqual([3, 3]);

    const after = new Map(
      againBody.data.view.shots.map((shot) => [
        shot.index,
        shot.candidates.map((candidate) => candidate.task_id),
      ]),
    );
    expect(after.get(1)).toEqual(before.get(1));
    expect(after.get(2)).toEqual(before.get(2));
    expect(after.get(3)).not.toEqual(before.get(3));
    const rows = await keyframeRows();
    expect(rows).toHaveLength(1);
  });

  it("刷新候选状态并选用关键帧", async () => {
    const created = await postKeys(ownerToken, { action: "generate", shot_index: 2 });
    const createdBody = (await created.json()) as { data: { view: ViralCloneKeyframeView } };
    const candidates = createdBody.data.view.shots.find((shot) => shot.index === 2)?.candidates ?? [];
    expect(candidates).toHaveLength(2);
    const chosen = candidates[1];
    if (!chosen) throw new Error("缺少候选");
    mockState.statuses.set(candidates[0]!.task_id, {
      state: "succeeded",
      assets: [{ url: "https://example.test/keyframe-a.jpg" }],
    });
    mockState.statuses.set(chosen.task_id, {
      state: "succeeded",
      assets: [{ url: "https://example.test/keyframe-b.jpg" }],
    });

    const refreshed = await postKeys(ownerToken, { action: "refresh" });
    expect(refreshed.status).toBe(200);
    const refreshedBody = (await refreshed.json()) as { data: { view: ViralCloneKeyframeView } };
    const shot2 = refreshedBody.data.view.shots.find((shot) => shot.index === 2);
    expect(shot2?.status).toBe("succeeded");
    expect(shot2?.candidates.map((item) => item.url)).toEqual([
      "https://example.test/keyframe-a.jpg",
      "https://example.test/keyframe-b.jpg",
    ]);

    const selected = await postKeys(ownerToken, {
      action: "select",
      shot_index: 2,
      task_id: chosen.task_id,
    });
    expect(selected.status).toBe(200);
    const selectedBody = (await selected.json()) as { data: { view: ViralCloneKeyframeView } };
    const chosenShot = selectedBody.data.view.shots.find((shot) => shot.index === 2);
    expect(chosenShot?.selected_task_id).toBe(chosen.task_id);
    expect(chosenShot?.keyframe_url).toBe("https://example.test/keyframe-b.jpg");
  });

  it("用户隔离：匿名 401，他人 404", async () => {
    const anonymous = await getKeyframesRoute(
      new Request(`http://localhost/api/front/reverse/records/${taskId}/keyframes`),
      { params: Promise.resolve({ id: String(taskId) }) },
    );
    expect(anonymous.status).toBe(401);
    expect((await getKeys(strangerToken)).status).toBe(404);
    expect((await postKeys(strangerToken, { action: "generate", shot_index: 1 })).status).toBe(404);
  });

  it("没有商品参考图时拒绝生成", async () => {
    const bare = await createProduct(ownerId, { title: "无图商品", sellingPoints: ["测试"] });
    productIds.push(bare.id);
    const plan = await saveViralClonePlan(ownerId, taskId, { product_id: bare.id });
    expect(plan.run_id).toBe(planRunId);
    const response = await postKeys(ownerToken, { action: "generate", shot_index: 1 });
    expect(response.status).toBe(409);
    const body = (await response.json()) as { message: string };
    expect(body.message).toContain("商品");
    const restore = await saveViralClonePlan(ownerId, taskId, { product_id: productId });
    expect(restore.run_id).toBe(planRunId);
  });
});
