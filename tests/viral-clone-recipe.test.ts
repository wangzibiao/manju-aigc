import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  GET as getRecipeRoute,
  POST as postRecipeRoute,
} from "@/app/api/front/reverse/records/[id]/recipe/route";
import type { ViralInsightV1 } from "@/lib/viral-insight";
import { VIRAL_CLONE_AUDIO_RECIPE } from "@/lib/viral-clone-audio";
import {
  VIRAL_CLONE_KEYFRAME_RECIPE,
  keyframeShotSignature,
  keyframeShotSnapshot,
} from "@/lib/viral-clone-keyframes";
import { VIRAL_CLONE_RECIPE, type ViralCloneRecipeView } from "@/lib/viral-clone-recipe";
import {
  VIRAL_CLONE_SHOT_VIDEO_RECIPE,
  SHOT_VIDEO_SECONDS,
} from "@/lib/viral-clone-shot-videos";
import { db } from "@/server/db";
import { deliverables, insights, products, reverseTasks, runs } from "@/server/db/schema";
import { createInsight } from "@/server/insights";
import { addProductAsset, createProduct } from "@/server/products";
import { inspectVideoQa } from "@/server/production/video-qa";
import { issueUserSession } from "@/server/user-store";
import { saveViralClonePlan } from "@/server/viral-clone-plan";
import { TestContext } from "./helpers";

const mockState = vi.hoisted(() => ({
  renders: 0,
  uploads: 0,
}));

vi.mock("@/server/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/ai")>();
  return {
    ...actual,
    // 模拟后台未配置文案模型：Recipe 必须走可用的规则兜底脚本。
    optionalScene: vi.fn(async () => null),
  };
});

vi.mock("@/server/assembly-media", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/assembly-media")>();
  return {
    ...actual,
    renderAssembly: vi.fn(async () => {
      mockState.renders += 1;
      return {
        video: new Uint8Array([1, 2, 3, 4, 5]),
        cover: new Uint8Array([9, 9, 9]),
        duration_sec: 15,
        width: 720,
        height: 1280,
        fps: 30,
        notes: [],
      };
    }),
  };
});

vi.mock("@/server/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/storage")>();
  return {
    ...actual,
    uploadToStorage: vi.fn(async (file: File) => {
      mockState.uploads += 1;
      const ext = file.type === "video/mp4" ? "mp4" : "jpg";
      const key = `viral-clone/assembly/recipe-${mockState.uploads}.${ext}`;
      return {
        url: `/api/media/${key}`,
        key,
        backend: "local" as const,
        size: file.size,
        mime: file.type,
        fileName: file.name,
        expiresAt: null,
      };
    }),
    deleteStoredMedia: vi.fn(async () => undefined),
  };
});

vi.mock("@/server/production/video-qa", () => ({
  inspectVideoQa: vi.fn(
    async (input: { videoUrl: string; shots: { index: number }[] }) => ({
      report: {
        status: "passed" as const,
        score: 92,
        vision: true,
        checks: [
          {
            id: "consistency" as const,
            label: "商品一致性",
            status: "passed" as const,
            note: "全部镜头未发现问题",
            failed_shots: [] as number[],
          },
          {
            id: "text" as const,
            label: "文字与花字",
            status: "passed" as const,
            note: "全部镜头未发现问题",
            failed_shots: [] as number[],
          },
          {
            id: "person" as const,
            label: "人物异常",
            status: "passed" as const,
            note: "全部镜头未出现人物",
            failed_shots: [] as number[],
          },
        ],
        shots: input.shots.map((shot) => ({
          index: shot.index,
          frame_url: "",
          status: "passed" as const,
          score: 92,
          note: "",
          checks: {
            consistency: { status: "passed" as const, note: "一致" },
            text: { status: "passed" as const, note: "文字完整" },
            person: { status: "skipped" as const, note: "画面未出现人物" },
          },
        })),
        note: "逐镜未发现异常",
        checked_at: Math.floor(Date.now() / 1000),
        video_url: input.videoUrl,
      },
      missed_shots: [] as number[],
    }),
  ),
}));

const ctx = new TestContext();
const taskIds: number[] = [];
const productIds: number[] = [];
const insightIds: number[] = [];
let ownerId = 0;
let strangerId = 0;
let ownerToken = "";
let strangerToken = "";
let productId = 0;
let taskId = 0;
let planTaskId = 0;
let planRunId = 0;

const SOURCE_A = "https://example.test/recipe-source-a.mp4";
const SOURCE_B = "https://example.test/recipe-source-b.mp4";
const SCRIPTS = ["承重测试开始。一百二十斤站上去。", "椅面不晃。收纳只要一秒。", "放回沙发缝。上车带走。"];

function payload(url: string): ViralInsightV1 {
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

function evidence(url: string) {
  return {
    source_url: url,
    understood_at: "2026-12-14T00:00:00.000Z",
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

async function seedInsight(url: string) {
  const insight = await createInsight(ownerId, { payload: payload(url), evidence: evidence(url) });
  insightIds.push(insight.insight.id);
  return insight.insight.id;
}

function shotSnapshot(index: number): ReturnType<typeof keyframeShotSnapshot> {
  return keyframeShotSnapshot({
    index,
    start: (index - 1) * 3,
    end: index * 3,
    shot_size: ["近景", "中景", "特写"][index - 1] ?? "中景",
    role: ["hook", "demo", "cta"][index - 1] ?? "demo",
    visual: ["主播手持折叠椅", "承重测试", "一秒收纳"][index - 1] ?? `画面 ${index}`,
    original_narration: `原片口播 ${index}`,
    script: SCRIPTS[index - 1] ?? "",
    text_overlay: index === 1 ? "承重 120kg" : "",
    selling_points: [],
    keep: true,
  });
}

function keyframeUrl(index: number): string {
  return `https://example.test/keyframe-${index}.jpg`;
}

function videoUrl(index: number): string {
  return `https://example.test/shot-${index}.mp4`;
}

function audioUrl(index: number): string {
  return `/api/media/viral-clone/audio/recipe-shot-${index}.mp3`;
}

async function seedAssembledStageRuns() {
  const keyframeOutput = {
    task_id: taskId,
    plan_run_id: planRunId,
    product_id: productId,
    product_title: "折叠承重椅",
    reference_urls: ["https://example.test/product-main.jpg"],
    points_per_image: 8,
    candidates_per_shot: 2,
    style_palette: "暖色",
    shots: [1, 2, 3].map((index) => {
      const snapshot = shotSnapshot(index);
      return {
        ...snapshot,
        prompt: `关键帧 ${index}`,
        signature: keyframeShotSignature(snapshot),
        status: "succeeded",
        selected_task_id: 900_000 + index,
        keyframe_url: keyframeUrl(index),
        candidates: [
          {
            task_id: 900_000 + index,
            url: keyframeUrl(index),
            state: "succeeded",
            at: Math.floor(Date.now() / 1000),
            variant: 1,
          },
        ],
        error: "",
      };
    }),
  };
  const [keyframeRun] = await db
    .insert(runs)
    .values({
      userId: ownerId,
      kind: "tool",
      recipeKey: VIRAL_CLONE_KEYFRAME_RECIPE,
      recipeVersion: "1",
      status: "succeeded",
      idempotencyKey: `keyframes:${planRunId}`,
      inputs: { task_id: taskId, plan_run_id: planRunId },
      output: keyframeOutput,
      updateTime: new Date(),
    })
    .returning();
  if (!keyframeRun) throw new Error("关键帧 Run 创建失败");

  const videoOutput = {
    task_id: taskId,
    plan_run_id: planRunId,
    keyframe_run_id: keyframeRun.id,
    product_id: productId,
    product_title: "折叠承重椅",
    points_per_video: 60,
    duration_seconds: SHOT_VIDEO_SECONDS,
    provider: "test-video",
    shots: [1, 2, 3].map((index) => ({
      ...shotSnapshot(index),
      prompt: `视频 ${index}`,
      keyframe_url: keyframeUrl(index),
      keyframe_task_id: 900_000 + index,
      status: "succeeded",
      task_id: 800_000 + index,
      video_url: videoUrl(index),
      provider: "test-video",
      error: "",
      at: Math.floor(Date.now() / 1000),
    })),
  };
  await db.insert(runs).values({
    userId: ownerId,
    kind: "tool",
    recipeKey: VIRAL_CLONE_SHOT_VIDEO_RECIPE,
    recipeVersion: "1",
    productId,
    status: "succeeded",
    idempotencyKey: `shot-videos:${planRunId}`,
    inputs: { task_id: taskId, plan_run_id: planRunId, product_id: productId },
    output: videoOutput,
    updateTime: new Date(),
  });

  const audioOutput = {
    task_id: taskId,
    plan_run_id: planRunId,
    shot_seconds: SHOT_VIDEO_SECONDS,
    bgm_id: null,
    bgm_title: "",
    bgm_url: "",
    bgm_volume: 0,
    shots: [1, 2, 3].map((index) => {
      const start = (index - 1) * 5;
      return {
        ...shotSnapshot(index),
        text: SCRIPTS[index - 1],
        status: "succeeded",
        audio_url: audioUrl(index),
        audio_duration_sec: 4.2,
        duration_source: "audio",
        provider: "test-tts",
        voice: "alloy",
        error: "",
        at: Math.floor(Date.now() / 1000),
        cues: [
          {
            shot_index: index,
            index: 1,
            start,
            end: start + 2.1,
            text: (SCRIPTS[index - 1]?.split("。")[0] ?? "") + "。",
          },
          {
            shot_index: index,
            index: 2,
            start: start + 2.1,
            end: start + 4.2,
            text: (SCRIPTS[index - 1]?.split("。")[1] ?? "") + "。",
          },
        ],
      };
    }),
  };
  await db.insert(runs).values({
    userId: ownerId,
    kind: "tool",
    recipeKey: VIRAL_CLONE_AUDIO_RECIPE,
    recipeVersion: "1",
    status: "succeeded",
    idempotencyKey: `viral-clone-audio:${planRunId}`,
    inputs: { task_id: taskId, plan_run_id: planRunId, shot_seconds: SHOT_VIDEO_SECONDS },
    output: audioOutput,
    updateTime: new Date(),
  });
}

async function saveShots(id: number) {
  const shots = Array.from({ length: 3 }, (_, index) => ({
    index: index + 1,
    script: SCRIPTS[index] ?? `镜头 ${index + 1} 口播。`,
  }));
  const plan = await saveViralClonePlan(ownerId, id, {
    product_id: productId,
    keep: ["结构", "节奏"],
    replace: ["品类", "价格"],
    selling_points: ["承重 120kg", "一秒收纳"],
    shots,
  });
  return plan.run_id ?? 0;
}

async function getRecipe(token: string, id = taskId) {
  return getRecipeRoute(
    new Request(`http://localhost/api/front/reverse/records/${id}/recipe`, {
      headers: { "x-user-token": token },
    }),
    { params: Promise.resolve({ id: String(id) }) },
  );
}

async function postRecipe(token: string, body: Record<string, unknown>, id = taskId) {
  return postRecipeRoute(
    new Request(`http://localhost/api/front/reverse/records/${id}/recipe`, {
      method: "POST",
      headers: { "x-user-token": token, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: String(id) }) },
  );
}

async function recipeRows() {
  return db
    .select()
    .from(runs)
    .where(and(eq(runs.userId, ownerId), eq(runs.recipeKey, VIRAL_CLONE_RECIPE)));
}

beforeAll(async () => {
  const owner = await ctx.createUser("recipe_owner");
  const stranger = await ctx.createUser("recipe_stranger");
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

  const task = await createReverseTask(ownerId, SOURCE_A);
  taskId = task.id;
  await seedInsight(SOURCE_A);

  const planTask = await createReverseTask(ownerId, SOURCE_B);
  planTaskId = planTask.id;
  await seedInsight(SOURCE_B);
}, 60_000);

beforeEach(async () => {
  await db.delete(runs).where(eq(runs.userId, ownerId));
  mockState.renders = 0;
  mockState.uploads = 0;
  planRunId = await saveShots(taskId);
  await seedAssembledStageRuns();
}, 60_000);

afterAll(async () => {
  await db.delete(runs).where(inArray(runs.userId, [ownerId, strangerId]));
  if (insightIds.length) await db.delete(insights).where(inArray(insights.id, insightIds));
  if (productIds.length) await db.delete(products).where(inArray(products.id, productIds));
  if (taskIds.length) await db.delete(reverseTasks).where(inArray(reverseTasks.id, taskIds));
  await ctx.cleanup();
}, 60_000);

describe("M3-BE-05 端到端 Recipe", () => {
  it("匿名 401，他人 404", async () => {
    const anonymous = await getRecipeRoute(
      new Request(`http://localhost/api/front/reverse/records/${taskId}/recipe`),
      { params: Promise.resolve({ id: String(taskId) }) },
    );
    expect(anonymous.status).toBe(401);
    expect((await getRecipe(strangerToken)).status).toBe(404);
    expect((await postRecipe(strangerToken, { action: "qa" })).status).toBe(404);
  });

  it("付费步骤未确认时拒绝执行", async () => {
    const response = await postRecipe(ownerToken, { action: "understand" }, planTaskId);
    expect(response.status).toBe(409);
    expect(((await response.json()) as { message: string }).message).toContain("确认");
  });

  it("规则兜底自动改写：无文案模型也能生成逐镜脚本并保存方案", async () => {
    const before = await getRecipe(ownerToken, planTaskId);
    expect(before.status).toBe(200);
    const beforeView = ((await before.json()) as { data: ViralCloneRecipeView }).data;
    const planStage = beforeView.stages.find((stage) => stage.key === "plan")!;
    expect(planStage.status).toBe("ready");
    expect(planStage.action).toBe("plan");
    expect(beforeView.next_action).toBe("plan");

    const planned = await postRecipe(
      ownerToken,
      { action: "plan", confirm: true, product_id: productId },
      planTaskId,
    );
    expect(planned.status).toBe(200);
    const body = (await planned.json()) as {
      data: { view: ViralCloneRecipeView; action: string; message: string };
    };
    expect(body.data.message).toContain("规则兜底");
    const view = body.data.view;
    expect(view.product_id).toBe(productId);
    const afterPlan = view.stages.find((stage) => stage.key === "plan")!;
    expect(afterPlan.status).toBe("done");
    expect(view.shot_count).toBe(3);
    expect(view.stages.find((stage) => stage.key === "keyframes")!.status).toBe("blocked");
    expect(view.checkpoints.find((item) => item.key === "plan")!.status).toBe("ready");
    expect(view.next_checkpoint).toBe("plan");

    const earlyKeyframes = await postRecipe(
      ownerToken,
      { action: "keyframes", confirm: true },
      planTaskId,
    );
    expect(earlyKeyframes.status).toBe(409);
    expect(((await earlyKeyframes.json()) as { message: string }).message).toContain("确认分镜");

    const confirmed = await postRecipe(
      ownerToken,
      { action: "confirm", checkpoint: "plan" },
      planTaskId,
    );
    expect(confirmed.status).toBe(200);
    const confirmedView = ((await confirmed.json()) as {
      data: { view: ViralCloneRecipeView };
    }).data.view;
    expect(confirmedView.checkpoints.find((item) => item.key === "plan")!.status).toBe(
      "confirmed",
    );
    expect(confirmedView.stages.find((stage) => stage.key === "keyframes")!.status).toBe("ready");
    expect(confirmedView.next_checkpoint).toBe("");

    const [planRun] = await db
      .select()
      .from(runs)
      .where(
        and(
          eq(runs.userId, ownerId),
          eq(runs.recipeKey, "video:viral_clone_plan"),
          sql`${runs.inputs}->>'task_id' = ${String(planTaskId)}`,
        ),
      );
    const plan = (planRun.inputs as { plan: { shots: { script: string }[] } }).plan;
    expect(plan.shots.every((shot) => shot.script.trim().length > 0)).toBe(true);
    expect(await recipeRows()).toHaveLength(1);
  }, 180_000);

  it("成片合成后质检通过并写入视频交付与分镜表", async () => {
    const before = await getRecipe(ownerToken);
    expect(before.status).toBe(200);
    const view = ((await before.json()) as { data: ViralCloneRecipeView }).data;
    expect(view.stages.find((stage) => stage.key === "keyframes")!.status).toBe("done");
    expect(view.stages.find((stage) => stage.key === "videos")!.status).toBe("done");
    expect(view.stages.find((stage) => stage.key === "audio")!.status).toBe("done");
    expect(view.stages.find((stage) => stage.key === "assemble")!.status).toBe("ready");
    expect(view.stages.find((stage) => stage.key === "qa")!.status).toBe("blocked");
    expect(view.checkpoints.find((item) => item.key === "plan")!.status).toBe("ready");
    expect(view.checkpoints.find((item) => item.key === "keyframes")!.status).toBe("ready");
    expect(view.checkpoints.find((item) => item.key === "final")!.status).toBe("pending");
    expect(view.next_checkpoint).toBe("plan");

    const planConfirmed = await postRecipe(ownerToken, { action: "confirm", checkpoint: "plan" });
    expect(planConfirmed.status).toBe(200);
    const keyframesConfirmed = await postRecipe(ownerToken, {
      action: "confirm",
      checkpoint: "keyframes",
    });
    expect(keyframesConfirmed.status).toBe(200);

    const assembled = await postRecipe(ownerToken, { action: "assemble" });
    expect(assembled.status).toBe(200);
    const assembledView = ((await assembled.json()) as { data: { view: ViralCloneRecipeView } }).data
      .view;
    expect(mockState.renders).toBe(1);
    expect(assembledView.stages.find((stage) => stage.key === "assemble")!.status).toBe("done");
    expect(assembledView.stages.find((stage) => stage.key === "qa")!.status).toBe("blocked");
    expect(assembledView.checkpoints.find((item) => item.key === "final")!.status).toBe("ready");
    expect(assembledView.next_checkpoint).toBe("final");

    const earlyQa = await postRecipe(ownerToken, { action: "qa" });
    expect(earlyQa.status).toBe(409);
    expect(((await earlyQa.json()) as { message: string }).message).toContain("确认成片");

    const finalConfirmed = await postRecipe(ownerToken, {
      action: "confirm",
      checkpoint: "final",
    });
    expect(finalConfirmed.status).toBe(200);
    const finalView = (
      (await finalConfirmed.json()) as { data: { view: ViralCloneRecipeView } }
    ).data.view;
    expect(finalView.stages.find((stage) => stage.key === "qa")!.status).toBe("ready");
    expect(finalView.next_checkpoint).toBe("");

    const qaResponse = await postRecipe(ownerToken, { action: "qa" });
    expect(qaResponse.status).toBe(200);
    const recipeRow = (await recipeRows())[0];
    expect(vi.mocked(inspectVideoQa).mock.calls.at(-1)?.[0].runId).toBe(recipeRow?.id);
    const qaView = ((await qaResponse.json()) as { data: { view: ViralCloneRecipeView } }).data
      .view;
    expect(qaView.status).toBe("draft");
    expect(qaView.qa?.passed).toBe(true);
    expect(qaView.qa?.vision).toBe(true);
    expect(qaView.qa?.shots).toHaveLength(3);
    expect(qaView.qa?.human).toBeNull();
    expect(qaView.qa?.deliverable_id).toBeGreaterThan(0);
    expect(qaView.qa?.storyboard).toHaveLength(3);
    expect(qaView.qa?.storyboard_md).toContain("爆款复刻分镜表");
    expect(qaView.qa?.storyboard_csv.split("\n")).toHaveLength(4);
    expect(qaView.qa?.checks.every((item) => item.passed)).toBe(true);
    expect(qaView.channel).toBe("douyin_video");
    expect(qaView.channel_label).toContain("抖音");
    expect(qaView.channels.map((item) => item.id)).toContain("douyin_video");
    expect(qaView.qa?.channel).toBe("douyin_video");
    expect(qaView.qa?.checks.some((item) => item.key === "channel_duration" && item.passed)).toBe(
      true,
    );
    expect(qaView.qa?.checks.some((item) => item.key === "channel_size" && item.passed)).toBe(true);

    const unknownChannel = await postRecipe(ownerToken, {
      action: "qa",
      channel: "no_such_channel",
    });
    expect(unknownChannel.status).toBe(400);

    const pendingQa = qaView.stages.find((stage) => stage.key === "qa")!;
    expect(pendingQa.status).toBe("ready");
    expect(pendingQa.detail).toContain("待人工确认");

    const rows = await db
      .select()
      .from(deliverables)
      .where(and(eq(deliverables.userId, ownerId), eq(deliverables.type, "video")));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.qaStatus).toBe("passed");
    expect(rows[0]?.status).toBe("draft");
    expect(rows[0]?.channel).toBe("douyin_video");
    expect(rows[0]?.exportUrl).toContain("/api/media/viral-clone/assembly/");
    expect(await recipeRows()).toHaveLength(1);

    // 人工复核通过后才算交付完成，并计入首版通过率。
    const reviewed = await postRecipe(ownerToken, {
      action: "review",
      verdict: "pass",
      note: "首版验收通过",
    });
    expect(reviewed.status).toBe(200);
    const reviewedView = ((await reviewed.json()) as {
      data: { view: ViralCloneRecipeView };
    }).data.view;
    expect(reviewedView.status).toBe("succeeded");
    expect(reviewedView.qa?.human?.verdict).toBe("pass");
    expect(reviewedView.qa?.first_pass).toEqual({ reviewed: 1, passed: 1, rate: 100 });
    expect(reviewedView.stages.find((stage) => stage.key === "qa")!.status).toBe("done");
    const reviewedRows = await db
      .select()
      .from(deliverables)
      .where(and(eq(deliverables.userId, ownerId), eq(deliverables.type, "video")));
    expect(reviewedRows[0]?.status).toBe("ready");

    // 退回单步：成片确认失效、质检重新受阻；同版本成片不能直接重申。
    const returned = await postRecipe(ownerToken, {
      action: "return",
      target_stage: "assemble",
      note: "字幕上移",
    });
    expect(returned.status).toBe(200);
    const returnedView = ((await returned.json()) as {
      data: { view: ViralCloneRecipeView };
    }).data.view;
    const returnedFinal = returnedView.checkpoints.find((item) => item.key === "final")!;
    expect(returnedFinal.status).toBe("returned");
    expect(returnedFinal.target).toBe("assemble");
    expect(returnedFinal.note).toBe("字幕上移");
    expect(returnedView.stages.find((stage) => stage.key === "qa")!.status).toBe("blocked");
    expect(returnedView.status).toBe("draft");

    const reconfirm = await postRecipe(ownerToken, { action: "confirm", checkpoint: "final" });
    expect(reconfirm.status).toBe(409);

    const reassembled = await postRecipe(ownerToken, { action: "assemble" });
    expect(reassembled.status).toBe(200);
    const reassembledView = ((await reassembled.json()) as {
      data: { view: ViralCloneRecipeView };
    }).data.view;
    expect(mockState.renders).toBe(2);
    expect(reassembledView.checkpoints.find((item) => item.key === "final")!.status).toBe("ready");

    // 新版本重新质检后人工判不通过：可定位到镜，首版结果仍保留首次判定。
    expect(
      (await postRecipe(ownerToken, { action: "confirm", checkpoint: "final" })).status,
    ).toBe(200);
    const qaAgain = await postRecipe(ownerToken, { action: "qa" });
    expect(qaAgain.status).toBe(200);
    const qaAgainView = ((await qaAgain.json()) as {
      data: { view: ViralCloneRecipeView };
    }).data.view;
    expect(qaAgainView.qa?.human).toBeNull();
    expect(qaAgainView.qa?.first_review?.verdict).toBe("pass");

    const failedReview = await postRecipe(ownerToken, {
      action: "review",
      verdict: "fail",
      failed_shots: [2],
      note: "字幕遮挡商品",
    });
    expect(failedReview.status).toBe(200);
    const failedView = ((await failedReview.json()) as {
      data: { view: ViralCloneRecipeView };
    }).data.view;
    expect(failedView.status).toBe("draft");
    expect(failedView.qa?.human?.verdict).toBe("fail");
    expect(failedView.qa?.human?.failed_shots).toEqual([2]);
    expect(failedView.qa?.first_review?.verdict).toBe("pass");
    expect(failedView.qa?.first_pass).toEqual({ reviewed: 1, passed: 1, rate: 100 });
    const failedStage = failedView.stages.find((stage) => stage.key === "qa")!;
    expect(failedStage.status).toBe("ready");
    expect(failedStage.detail).toContain("镜头 2");
  }, 900_000);

  it("成片未就绪时质检被拒绝", async () => {
    const response = await postRecipe(ownerToken, { action: "qa" });
    expect(response.status).toBe(409);
    expect((await db.select().from(deliverables).where(eq(deliverables.userId, ownerId)))).toHaveLength(0);
  });

  it("刷新动作不调用外部生成，只同步状态", async () => {
    const response = await postRecipe(ownerToken, { action: "refresh" });
    expect(response.status).toBe(200);
    const view = ((await response.json()) as { data: { view: ViralCloneRecipeView } }).data.view;
    expect(view.stages.find((stage) => stage.key === "assemble")!.status).toBe("ready");
    expect(mockState.renders).toBe(0);
  }, 180_000);
});
