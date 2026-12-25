import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as postKeyframesRoute } from "@/app/api/front/reverse/records/[id]/keyframes/route";
import {
  GET as getVideosRoute,
  POST as postVideosRoute,
} from "@/app/api/front/reverse/records/[id]/videos/route";
import type { ViralInsightV1 } from "@/lib/viral-insight";
import { VIRAL_CLONE_KEYFRAME_RECIPE } from "@/lib/viral-clone-keyframes";
import {
  VIRAL_CLONE_SHOT_VIDEO_RECIPE,
  type ViralCloneShotVideoView,
} from "@/lib/viral-clone-shot-videos";
import { db } from "@/server/db";
import { insights, products, reverseTasks, runs } from "@/server/db/schema";
import { createInsight } from "@/server/insights";
import { addProductAsset, createProduct } from "@/server/products";
import { issueUserSession } from "@/server/user-store";
import { saveViralClonePlan } from "@/server/viral-clone-plan";
import { TestContext } from "./helpers";

const mockState = vi.hoisted(() => ({
  nextId: 940_001,
  submissions: [] as {
    taskId: number;
    userId: number;
    type: string;
    prompt: string;
    provider: string;
    referenceUrls: string[];
    options: Record<string, unknown>;
    billing?: { points: number; scene: string; remark?: string };
  }[],
  statuses: new Map<number, { state: string; assets: { url: string }[]; message?: string }>(),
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
        type: String(input.type ?? ""),
        prompt: String(input.prompt ?? ""),
        provider: String(input.provider ?? ""),
        referenceUrls: Array.isArray(input.referenceUrls) ? (input.referenceUrls as string[]) : [],
        options: (input.options ?? {}) as Record<string, unknown>,
        billing: input.billing as { points: number; scene: string; remark?: string } | undefined,
      });
      mockState.statuses.set(taskId, { state: "running", assets: [] });
      return { id: taskId, state: "running", assets: [] as { url: string }[], message: "" };
    }),
    getGenerationStatus: vi.fn(async (_userId: number, _type: string, taskId: string) => {
      return (
        mockState.statuses.get(Number(taskId)) ?? { state: "running", assets: [], message: "" }
      );
    }),
  };
});

const ctx = new TestContext();
const taskIds: number[] = [];
const productIds: number[] = [];
const insightIds: number[] = [];
const sourceUrl = "https://example.test/shot-video-source.mp4";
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
      keyframe_url: `https://example.test/source-frame-${index}.jpg`,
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

async function getVideos(token: string, id = taskId) {
  return getVideosRoute(
    new Request(`http://localhost/api/front/reverse/records/${id}/videos`, {
      headers: { "x-user-token": token },
    }),
    { params: Promise.resolve({ id: String(id) }) },
  );
}

async function postVideos(token: string, body: Record<string, unknown>, id = taskId) {
  return postVideosRoute(
    new Request(`http://localhost/api/front/reverse/records/${id}/videos`, {
      method: "POST",
      headers: { "x-user-token": token, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: String(id) }) },
  );
}

async function postKeyframes(token: string, body: Record<string, unknown>, id = taskId) {
  return postKeyframesRoute(
    new Request(`http://localhost/api/front/reverse/records/${id}/keyframes`, {
      method: "POST",
      headers: { "x-user-token": token, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: String(id) }) },
  );
}

async function seedKeyframes() {
  const generated = await postKeyframes(ownerToken, { action: "generate", missing: true });
  expect(generated.status).toBe(200);
  const body = (await generated.json()) as {
    data: { view: { shots: { index: number; candidates: { task_id: number; variant: number }[] }[] } };
  };
  for (const shot of body.data.view.shots) {
    for (const candidate of shot.candidates) {
      mockState.statuses.set(candidate.task_id, {
        state: "succeeded",
        assets: [
          {
            url: `https://example.test/keyframe-${shot.index}-${String.fromCharCode(64 + candidate.variant)}.jpg`,
          },
        ],
      });
    }
  }
  const refreshed = await postKeyframes(ownerToken, { action: "refresh" });
  expect(refreshed.status).toBe(200);
}

async function videoRows(userId = ownerId) {
  return db
    .select()
    .from(runs)
    .where(and(eq(runs.userId, userId), eq(runs.recipeKey, VIRAL_CLONE_SHOT_VIDEO_RECIPE)));
}

function shotOf(view: ViralCloneShotVideoView, index: number) {
  const shot = view.shots.find((item) => item.index === index);
  if (!shot) throw new Error(`缺少镜头 ${index}`);
  return shot;
}

beforeAll(async () => {
  const owner = await ctx.createUser("shot_video_owner");
  const stranger = await ctx.createUser("shot_video_stranger");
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
    .where(
      and(
        eq(runs.userId, ownerId),
        inArray(runs.recipeKey, [VIRAL_CLONE_KEYFRAME_RECIPE, VIRAL_CLONE_SHOT_VIDEO_RECIPE]),
      ),
    );
  mockState.submissions.length = 0;
  mockState.statuses.clear();
  await seedKeyframes();
  mockState.submissions.length = 0;
}, 60_000);

afterAll(async () => {
  await db.delete(runs).where(inArray(runs.userId, [ownerId, strangerId]));
  if (insightIds.length) await db.delete(insights).where(inArray(insights.id, insightIds));
  if (productIds.length) await db.delete(products).where(inArray(products.id, productIds));
  if (taskIds.length) await db.delete(reverseTasks).where(inArray(reverseTasks.id, taskIds));
  await ctx.cleanup();
}, 60_000);

describe("M3 逐镜图生视频", () => {
  it("没有可用关键帧时拒绝生成", async () => {
    await db
      .delete(runs)
      .where(
        and(
          eq(runs.userId, ownerId),
          inArray(runs.recipeKey, [VIRAL_CLONE_KEYFRAME_RECIPE, VIRAL_CLONE_SHOT_VIDEO_RECIPE]),
        ),
      );
    const viewResponse = await getVideos(ownerToken);
    expect(viewResponse.status).toBe(200);
    const viewBody = (await viewResponse.json()) as { data: ViralCloneShotVideoView };
    expect(viewBody.data.keyframe_run_id).toBeNull();
    expect(viewBody.data.shots.every((shot) => !shot.keyframe_ready)).toBe(true);

    const response = await postVideos(ownerToken, {
      action: "generate",
      shot_index: 1,
      provider: "test-video",
    });
    expect(response.status).toBe(409);
    const body = (await response.json()) as { message: string };
    expect(body.message).toContain("关键帧");
    expect(mockState.submissions).toHaveLength(0);
  });

  it("单镜提交 5 秒 i2v，使用关键帧作为首帧", async () => {
    const response = await postVideos(ownerToken, {
      action: "generate",
      shot_index: 1,
      provider: "test-video",
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: {
        view: ViralCloneShotVideoView;
        generated_shots: number;
        submitted_tasks: number;
        points: number;
      };
    };
    expect(body.data.generated_shots).toBe(1);
    expect(body.data.submitted_tasks).toBe(1);
    expect(body.data.points).toBe(body.data.view.points_per_video);
    expect(body.data.view.provider).toBe("test-video");
    const shot1 = shotOf(body.data.view, 1);
    expect(shot1.status).toBe("generating");
    expect(shot1.task_id).toBeGreaterThan(0);
    expect(shot1.keyframe_url).toBe("https://example.test/keyframe-1-A.jpg");
    expect(shotOf(body.data.view, 2).task_id).toBeNull();
    expect(shotOf(body.data.view, 3).status).toBe("pending");

    expect(mockState.submissions).toHaveLength(1);
    const submission = mockState.submissions[0]!;
    expect(submission.type).toBe("video");
    expect(submission.provider).toBe("test-video");
    expect(submission.referenceUrls).toEqual(["https://example.test/keyframe-1-A.jpg"]);
    expect(submission.prompt).toContain("首帧");
    expect(submission.prompt).toContain("5 秒");
    expect(submission.prompt).toContain("完全一致");
    expect(submission.options).toMatchObject({
      product_id: productId,
      shot_index: 1,
      duration: "5",
      aspect_ratio: "9:16",
      count: "1",
      provider: "test-video",
    });
    expect(submission.billing?.scene).toBe("video_generate");
    expect(submission.billing?.points).toBe(body.data.view.points_per_video);

    const rows = await videoRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ productId, status: "running" });
    expect((rows[0]?.recipeKey ?? "")).toBe(VIRAL_CLONE_SHOT_VIDEO_RECIPE);
    expect((rows[0]?.inputs as { plan_run_id: number }).plan_run_id).toBe(planRunId);
  });

  it("改第 3 镜只替换该镜视频，前两镜任务保持不变", async () => {
    const first = await postVideos(ownerToken, {
      action: "generate",
      missing: true,
      provider: "test-video",
    });
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as { data: { view: ViralCloneShotVideoView } };
    expect(mockState.submissions).toHaveLength(3);
    for (const shot of firstBody.data.view.shots) {
      if (!shot.task_id) throw new Error("缺少任务");
      mockState.statuses.set(shot.task_id, {
        state: "succeeded",
        assets: [{ url: `https://example.test/video-${shot.index}.mp4` }],
      });
    }
    const refreshed = await postVideos(ownerToken, { action: "refresh" });
    expect(refreshed.status).toBe(200);
    const refreshedBody = (await refreshed.json()) as { data: { view: ViralCloneShotVideoView } };
    expect(refreshedBody.data.view.ready_count).toBe(3);
    const before = new Map(
      refreshedBody.data.view.shots.map((shot) => [
        shot.index,
        { taskId: shot.task_id, url: shot.video_url },
      ]),
    );

    mockState.submissions.length = 0;
    const again = await postVideos(ownerToken, {
      action: "generate",
      shot_index: 3,
      force: true,
      provider: "test-video",
    });
    expect(again.status).toBe(200);
    const againBody = (await again.json()) as { data: { view: ViralCloneShotVideoView } };
    expect(mockState.submissions).toHaveLength(1);
    expect(mockState.submissions[0]?.options.shot_index).toBe(3);

    for (const index of [1, 2]) {
      const shot = shotOf(againBody.data.view, index);
      expect(shot.task_id).toBe(before.get(index)?.taskId);
      expect(shot.video_url).toBe(before.get(index)?.url);
      expect(shot.status).toBe("succeeded");
    }
    const shot3 = shotOf(againBody.data.view, 3);
    expect(shot3.task_id).not.toBe(before.get(3)?.taskId);
    expect(shot3.status).toBe("generating");
    expect(shot3.video_url).toBe(before.get(3)?.url);
    expect(shot3.stale).toBe(false);
    expect(await videoRows()).toHaveLength(1);
  });

  it("失败后重试只新增该镜任务", async () => {
    const created = await postVideos(ownerToken, {
      action: "generate",
      shot_index: 2,
      provider: "test-video",
    });
    const createdBody = (await created.json()) as { data: { view: ViralCloneShotVideoView } };
    const firstTaskId = shotOf(createdBody.data.view, 2).task_id;
    if (!firstTaskId) throw new Error("缺少任务");
    mockState.statuses.set(firstTaskId, {
      state: "failed",
      assets: [],
      message: "上游视频生成失败",
    });
    const refreshed = await postVideos(ownerToken, { action: "refresh" });
    const refreshedBody = (await refreshed.json()) as { data: { view: ViralCloneShotVideoView } };
    const failedShot = shotOf(refreshedBody.data.view, 2);
    expect(failedShot.status).toBe("failed");
    expect(failedShot.error).toContain("上游视频生成失败");

    mockState.submissions.length = 0;
    const retried = await postVideos(ownerToken, {
      action: "generate",
      shot_index: 2,
      provider: "test-video",
    });
    expect(retried.status).toBe(200);
    const retriedBody = (await retried.json()) as { data: { view: ViralCloneShotVideoView } };
    expect(mockState.submissions).toHaveLength(1);
    expect(mockState.submissions[0]?.options.shot_index).toBe(2);
    const retriedShot = shotOf(retriedBody.data.view, 2);
    expect(retriedShot.task_id).not.toBe(firstTaskId);
    expect(retriedShot.status).toBe("generating");
    expect(retriedShot.error).toBe("");
    expect(shotOf(retriedBody.data.view, 1).task_id).toBeNull();
    expect(shotOf(retriedBody.data.view, 3).task_id).toBeNull();
  });

  it("关键帧更换后标记该镜视频已使用旧关键帧", async () => {
    const created = await postVideos(ownerToken, {
      action: "generate",
      shot_index: 1,
      provider: "test-video",
    });
    const createdBody = (await created.json()) as { data: { view: ViralCloneShotVideoView } };
    const videoTaskId = shotOf(createdBody.data.view, 1).task_id;
    if (!videoTaskId) throw new Error("缺少任务");
    mockState.statuses.set(videoTaskId, {
      state: "succeeded",
      assets: [{ url: "https://example.test/video-1.mp4" }],
    });
    await postVideos(ownerToken, { action: "refresh" });

    const keyframes = await postKeyframes(ownerToken, { action: "refresh" });
    const keyframeBody = (await keyframes.json()) as {
      data: {
        view: {
          shots: { index: number; candidates: { task_id: number; url: string }[] }[];
        };
      };
    };
    const shot1 = keyframeBody.data.view.shots.find((item) => item.index === 1);
    const alternative = shot1?.candidates.find((item) => item.url.endsWith("-B.jpg"));
    if (!alternative) throw new Error("缺少候选 B");
    const selected = await postKeyframes(ownerToken, {
      action: "select",
      shot_index: 1,
      task_id: alternative.task_id,
    });
    expect(selected.status).toBe(200);

    const response = await getVideos(ownerToken);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: ViralCloneShotVideoView };
    const shot = shotOf(body.data, 1);
    expect(shot.keyframe_url).toBe("https://example.test/keyframe-1-B.jpg");
    expect(shot.stale).toBe(true);
    expect(shot.video_url).toBe("https://example.test/video-1.mp4");
  });

  it("用户隔离：匿名 401，他人 404", async () => {
    const anonymous = await getVideosRoute(
      new Request(`http://localhost/api/front/reverse/records/${taskId}/videos`),
      { params: Promise.resolve({ id: String(taskId) }) },
    );
    expect(anonymous.status).toBe(401);
    expect((await getVideos(strangerToken)).status).toBe(404);
    expect(
      (
        await postVideos(strangerToken, {
          action: "generate",
          shot_index: 1,
          provider: "test-video",
        })
      ).status,
    ).toBe(404);
  });

  it("没有保存改写方案时返回 409", async () => {
    const task = await createReverseTask(ownerId, "https://example.test/no-plan-videos.mp4");
    const insight = await createInsight(ownerId, {
      payload: payload(task.sourceUrl),
      evidence: evidence(task.sourceUrl),
    });
    insightIds.push(insight.insight.id);
    const response = await getVideos(ownerToken, task.id);
    expect(response.status).toBe(409);
    const body = (await response.json()) as { message: string };
    expect(body.message).toContain("保存改写方案");
  });
});
