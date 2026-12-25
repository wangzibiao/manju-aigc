import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  GET as getAssemblyRoute,
  POST as postAssemblyRoute,
} from "@/app/api/front/reverse/records/[id]/assembly/route";
import type { ViralInsightV1 } from "@/lib/viral-insight";
import { VIRAL_CLONE_ASSEMBLY_RECIPE } from "@/lib/viral-clone-assembly";
import {
  VIRAL_CLONE_KEYFRAME_RECIPE,
  keyframeShotSignature,
  keyframeShotSnapshot,
} from "@/lib/viral-clone-keyframes";
import { VIRAL_CLONE_AUDIO_RECIPE } from "@/lib/viral-clone-audio";
import {
  VIRAL_CLONE_SHOT_VIDEO_RECIPE,
  SHOT_VIDEO_SECONDS,
} from "@/lib/viral-clone-shot-videos";
import type { ViralCloneAssemblyView } from "@/lib/viral-clone-assembly";
import { db } from "@/server/db";
import { assets, insights, products, reverseTasks, runs } from "@/server/db/schema";
import { createInsight } from "@/server/insights";
import { addProductAsset, createProduct } from "@/server/products";
import { issueUserSession } from "@/server/user-store";
import { saveViralClonePlan } from "@/server/viral-clone-plan";
import { TestContext } from "./helpers";

const mockState = vi.hoisted(() => ({
  renders: [] as {
    shots: { index: number; video_url: string; audio_url: string }[];
    cues: { text: string }[];
    bgm: { url: string; volume: number } | null;
  }[],
  uploads: [] as { name: string; type: string; folder: string }[],
  deleted: [] as string[],
  uploaded: 0,
}));

vi.mock("@/server/assembly-media", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/assembly-media")>();
  return {
    ...actual,
    renderAssembly: vi.fn(
      async (input: {
        shots: { index: number; video_url: string; audio_url: string }[];
        cues: { text: string }[];
        bgm: { url: string; volume: number } | null;
      }) => {
        mockState.renders.push({
          shots: input.shots,
          cues: input.cues,
          bgm: input.bgm,
        });
        return {
          video: new Uint8Array([1, 2, 3, 4]),
          cover: new Uint8Array([9, 9]),
          duration_sec: 15,
          width: 720,
          height: 1280,
          fps: 30,
          notes: [],
        };
      },
    ),
  };
});

vi.mock("@/server/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/storage")>();
  return {
    ...actual,
    uploadToStorage: vi.fn(
      async (file: File, options: { folder?: string } = {}) => {
        mockState.uploaded += 1;
        mockState.uploads.push({
          name: file.name,
          type: file.type,
          folder: options.folder ?? "",
        });
        const ext = file.type === "video/mp4" ? "mp4" : "jpg";
        const key = `viral-clone/assembly/final-${mockState.uploaded}.${ext}`;
        return {
          url: `/api/media/${key}`,
          key,
          backend: "local" as const,
          size: file.size,
          mime: file.type,
          fileName: file.name,
          expiresAt: null,
        };
      },
    ),
    deleteStoredMedia: vi.fn(async (url: string) => {
      mockState.deleted.push(url);
    }),
  };
});

const ctx = new TestContext();
const taskIds: number[] = [];
const productIds: number[] = [];
const insightIds: number[] = [];
const assetIds: number[] = [];
const sourceUrl = "https://example.test/assembly-source.mp4";
let ownerId = 0;
let strangerId = 0;
let ownerToken = "";
let strangerToken = "";
let productId = 0;
let taskId = 0;
let planRunId = 0;
let insightId = 0;
let bgmId = 0;
let keyframeRunId = 0;
let videoRunId = 0;
let audioRunId = 0;

const SCRIPTS = ["承重测试开始。一百二十斤站上去。", "椅面不晃。收纳只要一秒。", "放回沙发缝。上车带走。"];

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

async function getAssembly(token: string, id = taskId) {
  return getAssemblyRoute(
    new Request(`http://localhost/api/front/reverse/records/${id}/assembly`, {
      headers: { "x-user-token": token },
    }),
    { params: Promise.resolve({ id: String(id) }) },
  );
}

async function postAssembly(token: string, id = taskId) {
  return postAssemblyRoute(
    new Request(`http://localhost/api/front/reverse/records/${id}/assembly`, {
      method: "POST",
      headers: { "x-user-token": token, "content-type": "application/json" },
      body: JSON.stringify({ action: "assemble" }),
    }),
    { params: Promise.resolve({ id: String(id) }) },
  );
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
  return `/api/media/viral-clone/audio/shot-${index}.mp3`;
}

async function seedStageRuns() {
  const keyframeOutput = {
    task_id: taskId,
    plan_run_id: planRunId,
    insight_id: insightId,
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
  keyframeRunId = keyframeRun.id;

  const videoOutput = {
    task_id: taskId,
    plan_run_id: planRunId,
    keyframe_run_id: keyframeRunId,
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
  const [videoRun] = await db
    .insert(runs)
    .values({
      userId: ownerId,
      kind: "tool",
      recipeKey: VIRAL_CLONE_SHOT_VIDEO_RECIPE,
      recipeVersion: "1",
      productId,
      status: "succeeded",
      idempotencyKey: `shot-videos:${planRunId}`,
      inputs: {
        task_id: taskId,
        plan_run_id: planRunId,
        keyframe_run_id: keyframeRunId,
        product_id: productId,
        duration_seconds: SHOT_VIDEO_SECONDS,
      },
      output: videoOutput,
      updateTime: new Date(),
    })
    .returning();
  if (!videoRun) throw new Error("逐镜视频 Run 创建失败");
  videoRunId = videoRun.id;

  const audioOutput = {
    task_id: taskId,
    plan_run_id: planRunId,
    shot_seconds: SHOT_VIDEO_SECONDS,
    bgm_id: bgmId,
    bgm_title: "轻快鼓点",
    bgm_url: "https://example.test/bgm-light.mp3",
    bgm_volume: 30,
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
  const [audioRun] = await db
    .insert(runs)
    .values({
      userId: ownerId,
      kind: "tool",
      recipeKey: VIRAL_CLONE_AUDIO_RECIPE,
      recipeVersion: "1",
      status: "succeeded",
      idempotencyKey: `viral-clone-audio:${planRunId}`,
      inputs: { task_id: taskId, plan_run_id: planRunId, shot_seconds: SHOT_VIDEO_SECONDS },
      output: audioOutput,
      updateTime: new Date(),
    })
    .returning();
  if (!audioRun) throw new Error("配音 Run 创建失败");
  audioRunId = audioRun.id;
}

async function mutateRunOutput(
  runId: number,
  mutate: (output: Record<string, unknown>) => void,
) {
  const [row] = await db.select().from(runs).where(eq(runs.id, runId)).limit(1);
  if (!row) throw new Error("Run 不存在");
  const output = row.output as Record<string, unknown>;
  mutate(output);
  await db.update(runs).set({ output, updateTime: new Date() }).where(eq(runs.id, runId));
}

async function saveShots(count: number) {
  const shots = Array.from({ length: count }, (_, index) => ({
    index: index + 1,
    script: SCRIPTS[index] ?? `镜头 ${index + 1} 口播。`,
  }));
  const plan = await saveViralClonePlan(ownerId, taskId, {
    product_id: productId,
    keep: ["结构", "节奏"],
    replace: ["品类", "价格"],
    selling_points: ["承重 120kg", "一秒收纳"],
    shots,
  });
  return plan.run_id ?? 0;
}

async function assemblyRows() {
  return db
    .select()
    .from(runs)
    .where(and(eq(runs.userId, ownerId), eq(runs.recipeKey, VIRAL_CLONE_ASSEMBLY_RECIPE)));
}

beforeAll(async () => {
  const owner = await ctx.createUser("assembly_owner");
  const stranger = await ctx.createUser("assembly_stranger");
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
  insightId = insight.insight.id;
  planRunId = await saveShots(3);

  const [bgm] = await db
    .insert(assets)
    .values({
      externalUserId: String(ownerId),
      type: "audio",
      url: "https://example.test/bgm-light.mp3",
      source: "public",
      meta: { title: "轻快鼓点", category: "BGM", status: "enabled", tags: ["轻快"] },
    })
    .returning();
  if (!bgm) throw new Error("BGM 素材创建失败");
  bgmId = bgm.id;
  assetIds.push(bgm.id);
}, 60_000);

beforeEach(async () => {
  await db
    .delete(runs)
    .where(and(eq(runs.userId, ownerId), eq(runs.recipeKey, VIRAL_CLONE_ASSEMBLY_RECIPE)));
  mockState.renders.length = 0;
  mockState.uploads.length = 0;
  mockState.deleted.length = 0;
  mockState.uploaded = 0;
  planRunId = await saveShots(3);
  await db
    .delete(runs)
    .where(
      and(
        eq(runs.userId, ownerId),
        inArray(runs.recipeKey, [
          VIRAL_CLONE_KEYFRAME_RECIPE,
          VIRAL_CLONE_SHOT_VIDEO_RECIPE,
          VIRAL_CLONE_AUDIO_RECIPE,
        ]),
      ),
    );
  await seedStageRuns();
}, 60_000);

afterAll(async () => {
  await db.delete(runs).where(inArray(runs.userId, [ownerId, strangerId]));
  if (insightIds.length) await db.delete(insights).where(inArray(insights.id, insightIds));
  if (assetIds.length) await db.delete(assets).where(inArray(assets.id, assetIds));
  if (productIds.length) await db.delete(products).where(inArray(products.id, productIds));
  if (taskIds.length) await db.delete(reverseTasks).where(inArray(reverseTasks.id, taskIds));
  await ctx.cleanup();
}, 60_000);

describe("M3-BE-04 成片组装", () => {
  it("匿名 401，他人 404", async () => {
    const anonymous = await getAssemblyRoute(
      new Request(`http://localhost/api/front/reverse/records/${taskId}/assembly`),
      { params: Promise.resolve({ id: String(taskId) }) },
    );
    expect(anonymous.status).toBe(401);
    expect((await getAssembly(strangerToken)).status).toBe(404);
    expect((await postAssembly(strangerToken)).status).toBe(404);
  });

  it("逐镜视频未完成时列出缺口并拒绝合成", async () => {
    await mutateRunOutput(videoRunId, (output) => {
      const shots = output.shots as { index: number; status: string }[];
      const target = shots.find((shot) => shot.index === 2);
      if (target) target.status = "generating";
    });

    const response = await getAssembly(ownerToken);
    expect(response.status).toBe(200);
    const view = ((await response.json()) as { data: ViralCloneAssemblyView }).data;
    expect(view.ready_count).toBe(2);
    expect(view.blocked_count).toBe(1);
    expect(view.blockers.some((item) => item.includes("镜头 2"))).toBe(true);

    const assembled = await postAssembly(ownerToken);
    expect(assembled.status).toBe(409);
    expect(mockState.renders).toHaveLength(0);
    expect(await assemblyRows()).toHaveLength(0);
  });

  it("全部就绪后合成 9:16 成片并写入组装 Run", async () => {
    const response = await postAssembly(ownerToken);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { view: ViralCloneAssemblyView; duration_sec: number; size_bytes: number };
    };
    const view = body.data.view;
    expect(body.data.duration_sec).toBe(15);
    expect(body.data.size_bytes).toBe(4);
    expect(view.status).toBe("succeeded");
    expect(view.video_url).toContain("/api/media/viral-clone/assembly/");
    expect(view.cover_url).toContain("/api/media/viral-clone/assembly/");
    expect(view.width).toBe(720);
    expect(view.height).toBe(1280);
    expect(view.fps).toBe(30);
    expect(view.duration_sec).toBe(15);
    expect(view.stale).toBe(false);
    expect(view.bgm_title).toBe("轻快鼓点");
    expect(view.subtitle_srt).toContain("承重测试开始。");
    expect(view.ready_count).toBe(3);

    expect(mockState.renders).toHaveLength(1);
    expect(mockState.renders[0]?.shots.map((shot) => shot.video_url)).toEqual([
      videoUrl(1),
      videoUrl(2),
      videoUrl(3),
    ]);
    expect(mockState.renders[0]?.shots.map((shot) => shot.audio_url)).toEqual([
      audioUrl(1),
      audioUrl(2),
      audioUrl(3),
    ]);
    expect(mockState.renders[0]?.cues).toHaveLength(6);
    expect(mockState.renders[0]?.bgm).toEqual({
      url: "https://example.test/bgm-light.mp3",
      volume: 30,
    });
    expect(mockState.uploads.map((item) => item.type)).toEqual(["video/mp4", "image/jpeg"]);

    const rows = await assemblyRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("succeeded");
    expect((rows[0]?.inputs as { plan_run_id: number }).plan_run_id).toBe(planRunId);
    const output = rows[0]?.output as { fingerprint: string; video_url: string };
    expect(output.fingerprint).toHaveLength(64);
    expect(output.video_url).toBe(view.video_url);
  });

  it("素材变化后标记 stale，重新合成会替换旧产物", async () => {
    const first = await postAssembly(ownerToken);
    expect(first.status).toBe(200);
    const firstView = ((await first.json()) as { data: { view: ViralCloneAssemblyView } }).data.view;

    await mutateRunOutput(videoRunId, (output) => {
      const shots = output.shots as { index: number; video_url: string }[];
      const target = shots.find((shot) => shot.index === 1);
      if (target) target.video_url = "https://example.test/shot-1-v2.mp4";
    });

    const staleResponse = await getAssembly(ownerToken);
    const staleView = ((await staleResponse.json()) as { data: ViralCloneAssemblyView }).data;
    expect(staleView.stale).toBe(true);
    expect(staleView.blockers).toHaveLength(0);
    expect(staleView.video_url).toBe(firstView.video_url);

    const second = await postAssembly(ownerToken);
    expect(second.status).toBe(200);
    const secondView = ((await second.json()) as { data: { view: ViralCloneAssemblyView } }).data
      .view;
    expect(secondView.stale).toBe(false);
    expect(secondView.video_url).not.toBe(firstView.video_url);
    expect(mockState.renders[1]?.shots[0]?.video_url).toBe(
      "https://example.test/shot-1-v2.mp4",
    );
    expect(mockState.deleted).toContain(firstView.video_url);
    expect(mockState.deleted).toContain(firstView.cover_url);
  });

  it("配音脚本变更后标记 stale 并阻止合成", async () => {
    await mutateRunOutput(audioRunId, (output) => {
      const shots = output.shots as { index: number; text: string }[];
      const target = shots.find((shot) => shot.index === 1);
      if (target) target.text = "旧口播第一句。旧口播第二句。";
    });

    const response = await getAssembly(ownerToken);
    const view = ((await response.json()) as { data: ViralCloneAssemblyView }).data;
    expect(view.ready_count).toBe(2);
    expect(view.blockers.some((item) => item.includes("配音脚本已更新"))).toBe(true);

    const assembled = await postAssembly(ownerToken);
    expect(assembled.status).toBe(409);
    expect(mockState.renders).toHaveLength(0);
  });

  it("合成失败时保留上一次成片并记录错误", async () => {
    const first = await postAssembly(ownerToken);
    expect(first.status).toBe(200);
    const firstView = ((await first.json()) as { data: { view: ViralCloneAssemblyView } }).data.view;

    const { renderAssembly } = await import("@/server/assembly-media");
    vi.mocked(renderAssembly).mockRejectedValueOnce(new Error("字幕字体缺失"));

    const failed = await postAssembly(ownerToken);
    expect(failed.status).toBe(502);
    const failedBody = (await failed.json()) as { message: string };
    expect(failedBody.message).toContain("字幕字体缺失");

    const viewResponse = await getAssembly(ownerToken);
    const view = ((await viewResponse.json()) as { data: ViralCloneAssemblyView }).data;
    expect(view.status).toBe("failed");
    expect(view.error).toContain("字幕字体缺失");
    expect(view.video_url).toBe(firstView.video_url);
  });
});
