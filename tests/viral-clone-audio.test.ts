import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  GET as getAudioRoute,
  POST as postAudioRoute,
} from "@/app/api/front/reverse/records/[id]/audio/route";
import type { ViralInsightV1 } from "@/lib/viral-insight";
import {
  SHOT_AUDIO_SECONDS,
  VIRAL_CLONE_AUDIO_RECIPE,
  type ViralCloneAudioView,
} from "@/lib/viral-clone-audio";
import { db } from "@/server/db";
import { assets, insights, reverseTasks, runs } from "@/server/db/schema";
import { createInsight } from "@/server/insights";
import { findUserById, issueUserSession } from "@/server/user-store";
import { saveViralClonePlan } from "@/server/viral-clone-plan";
import { TestContext } from "./helpers";

const mockState = vi.hoisted(() => ({
  duration: 4.2 as number | null,
  calls: [] as { text: string; voice: string }[],
  failTexts: new Set<string>(),
  stored: 0,
}));

vi.mock("@/server/tts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/tts")>();
  return {
    ...actual,
    listTtsProviders: vi.fn(async () => [
      {
        id: 1,
        provider: "test-tts",
        name: "测试配音",
        model: "tts-1",
        voice: "alloy",
        voices: ["alloy", "nova"],
        speed: 1,
      },
    ]),
    findTtsConfig: vi.fn(async (provider: string) => {
      if (provider !== "test-tts") throw new actual.TtsError("服务商未配置", 409);
      return {
        config: {
          id: 1,
          name: "测试配音",
          provider: "test-tts",
          endpoint: "https://example.test/audio/speech",
          apiKey: "test-key",
          model: "tts-1",
          priority: 0,
          extra: "",
          protocol: "",
          params: { voice: "alloy", voices: ["alloy", "nova"] },
        },
        voice: "alloy",
        voices: ["alloy", "nova"],
        speed: 1,
      };
    }),
    synthesizeSpeech: vi.fn(
      async (input: { text: string; voice?: string }) => {
        mockState.calls.push({ text: input.text, voice: input.voice ?? "" });
        if (mockState.failTexts.has(input.text)) throw new Error("上游配音失败");
        return {
          buffer: new Uint8Array([1, 2, 3]),
          mime: "audio/mpeg",
          voice: input.voice || "alloy",
        };
      },
    ),
    probeAudioSeconds: vi.fn(async () => mockState.duration),
    storeSpeech: vi.fn(async (_userId: number, _buffer: Uint8Array, _mime: string, index: number) => {
      mockState.stored += 1;
      return `https://example.test/audio/shot-${index}-${mockState.stored}.mp3`;
    }),
  };
});

const ctx = new TestContext();
const taskIds: number[] = [];
const insightIds: number[] = [];
const assetIds: number[] = [];
const sourceUrl = "https://example.test/audio-source.mp4";
let ownerId = 0;
let strangerId = 0;
let ownerToken = "";
let strangerToken = "";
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

async function getAudio(token: string, id = taskId) {
  return getAudioRoute(
    new Request(`http://localhost/api/front/reverse/records/${id}/audio`, {
      headers: { "x-user-token": token },
    }),
    { params: Promise.resolve({ id: String(id) }) },
  );
}

async function postAudio(token: string, body: Record<string, unknown>, id = taskId) {
  return postAudioRoute(
    new Request(`http://localhost/api/front/reverse/records/${id}/audio`, {
      method: "POST",
      headers: { "x-user-token": token, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: String(id) }) },
  );
}

async function audioRows() {
  return db
    .select()
    .from(runs)
    .where(and(eq(runs.userId, ownerId), eq(runs.recipeKey, VIRAL_CLONE_AUDIO_RECIPE)));
}

function shotOf(view: ViralCloneAudioView, index: number) {
  const shot = view.shots.find((item) => item.index === index);
  if (!shot) throw new Error(`缺少镜头 ${index}`);
  return shot;
}

async function generate(body: Record<string, unknown>) {
  const response = await postAudio(ownerToken, body);
  expect(response.status).toBe(200);
  return (await response.json()) as {
    data: {
      view: ViralCloneAudioView;
      generated_shots: number;
      succeeded_shots: number;
      failed_shots: number;
      cue_count: number;
    };
  };
}

beforeAll(async () => {
  const owner = await ctx.createUser("audio_owner");
  await ctx.fundUser(owner.id, 1000);
  const stranger = await ctx.createUser("audio_stranger");
  ownerId = owner.id;
  strangerId = stranger.id;
  ownerToken = await issueUserSession(ownerId);
  strangerToken = await issueUserSession(strangerId);

  const task = await createReverseTask(ownerId, sourceUrl);
  taskId = task.id;
  const insight = await createInsight(ownerId, { payload: payload(), evidence: evidence() });
  insightIds.push(insight.insight.id);
  const plan = await saveViralClonePlan(ownerId, taskId, {
    keep: ["结构", "节奏"],
    replace: ["品类", "价格"],
    selling_points: ["承重 120kg", "一秒收纳"],
    shots: [
      { index: 1, script: "先看承重测试。一百二十斤站上去也不晃。" },
      { index: 2, script: "一百二十斤站上去也不晃。" },
      { index: 3, script: "一秒收进沙发缝。" },
    ],
  });
  planRunId = plan.run_id ?? 0;

  const rows = await db
    .insert(assets)
    .values([
      {
        externalUserId: String(ownerId),
        type: "audio",
        url: "https://example.test/bgm-light.mp3",
        source: "public",
        meta: { title: "轻快鼓点", category: "BGM", status: "enabled", tags: ["轻快"] },
      },
      {
        externalUserId: String(ownerId),
        type: "audio",
        url: "https://example.test/bgm-warm.mp3",
        source: "public",
        meta: { title: "温暖钢琴", category: "BGM", status: "enabled", tags: ["温暖"] },
      },
    ])
    .returning();
  assetIds.push(...rows.map((row) => row.id));
}, 60_000);

beforeEach(async () => {
  await db
    .delete(runs)
    .where(and(eq(runs.userId, ownerId), eq(runs.recipeKey, VIRAL_CLONE_AUDIO_RECIPE)));
  mockState.duration = 4.2;
  mockState.calls.length = 0;
  mockState.failTexts.clear();
  mockState.stored = 0;
});

afterAll(async () => {
  await db.delete(runs).where(inArray(runs.userId, [ownerId, strangerId]));
  if (insightIds.length) await db.delete(insights).where(inArray(insights.id, insightIds));
  if (assetIds.length) await db.delete(assets).where(inArray(assets.id, assetIds));
  if (taskIds.length) await db.delete(reverseTasks).where(inArray(reverseTasks.id, taskIds));
  await ctx.cleanup();
}, 60_000);

describe("M3-BE-03 配音与字幕", () => {
  it("没有保存改写方案时返回 409", async () => {
    const task = await createReverseTask(ownerId, "https://example.test/no-plan-audio.mp4");
    const insight = await createInsight(ownerId, {
      payload: payload(task.sourceUrl),
      evidence: evidence(task.sourceUrl),
    });
    insightIds.push(insight.insight.id);
    const response = await getAudio(ownerToken, task.id);
    expect(response.status).toBe(409);
    const body = (await response.json()) as { message: string };
    expect(body.message).toContain("保存改写方案");
  });

  it("匿名 401，他人 404", async () => {
    const anonymous = await getAudioRoute(
      new Request(`http://localhost/api/front/reverse/records/${taskId}/audio`),
      { params: Promise.resolve({ id: String(taskId) }) },
    );
    expect(anonymous.status).toBe(401);
    expect((await getAudio(strangerToken)).status).toBe(404);
    expect(
      (
        await postAudio(strangerToken, {
          action: "generate",
          shot_index: 1,
          provider: "test-tts",
        })
      ).status,
    ).toBe(404);
  });

  it("单镜生成 TTS，并按实测音频时长生成逐句字幕", async () => {
    const response = await postAudio(ownerToken, {
      action: "generate",
      shot_index: 1,
      provider: "test-tts",
      voice: "nova",
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { view: ViralCloneAudioView; succeeded_shots: number; cue_count: number };
    };
    expect(body.data.succeeded_shots).toBe(1);
    expect(body.data.cue_count).toBe(2);
    expect(mockState.calls).toHaveLength(1);
    expect(mockState.calls[0]).toMatchObject({
      text: "先看承重测试。一百二十斤站上去也不晃。",
      voice: "nova",
    });

    const shot1 = shotOf(body.data.view, 1);
    expect(shot1.status).toBe("succeeded");
    expect(shot1.audio_url).toContain("shot-1");
    expect(shot1.audio_duration_sec).toBe(4.2);
    expect(shot1.duration_source).toBe("audio");
    expect(shot1.cues).toHaveLength(2);
    expect(shot1.cues[0]).toMatchObject({ start: 0, text: "先看承重测试。" });
    expect(shot1.cues[1]?.end).toBe(4.2);
    expect(body.data.view.subtitle_srt).toContain("00:00:00,000 -->");
    expect(body.data.view.subtitle_srt).toContain("一百二十斤站上去也不晃。");
    expect(shotOf(body.data.view, 2).status).toBe("pending");
    expect(shotOf(body.data.view, 3).status).toBe("pending");

    const rows = await audioRows();
    expect(rows).toHaveLength(1);
    expect((rows[0]?.inputs as { plan_run_id: number }).plan_run_id).toBe(planRunId);
    expect(rows[0]?.status).toBe("draft");
  });

  it("批量生成后单镜重做只替换该镜，其他镜头音频与字幕不变", async () => {
    const first = await generate({ action: "generate", missing: true, provider: "test-tts" });
    expect(first.data.succeeded_shots).toBe(3);
    const before = new Map(
      first.data.view.shots.map((shot) => [
        shot.index,
        { url: shot.audio_url, at: shot.at, cues: shot.cues },
      ]),
    );
    const shot2 = shotOf(first.data.view, 2);
    expect(shot2.cues[0]?.start).toBe(5);
    expect(shotOf(first.data.view, 3).cues[0]?.start).toBe(10);

    mockState.duration = 3.5;
    mockState.calls.length = 0;
    const again = await generate({
      action: "generate",
      shot_index: 2,
      provider: "test-tts",
    });
    expect(mockState.calls).toHaveLength(1);
    for (const index of [1, 3]) {
      const shot = shotOf(again.data.view, index);
      expect(shot.audio_url).toBe(before.get(index)?.url);
      expect(shot.at).toBe(before.get(index)?.at);
      expect(shot.cues).toEqual(before.get(index)?.cues);
    }
    const updated = shotOf(again.data.view, 2);
    expect(updated.audio_url).not.toBe(before.get(2)?.url);
    expect(updated.audio_duration_sec).toBe(3.5);
    expect(updated.cues[0]?.start).toBe(5);
    expect(updated.cues[updated.cues.length - 1]?.end).toBe(8.5);
  });

  it("脚本修改后标记 stale，重新配音后更新文本与字幕", async () => {
    await generate({ action: "generate", shot_index: 1, provider: "test-tts" });
    await saveViralClonePlan(ownerId, taskId, {
      shots: [{ index: 1, script: "新脚本第一句。新脚本第二句。" }],
    });

    const before = await getAudio(ownerToken);
    const staleShot = shotOf((await before.json() as { data: ViralCloneAudioView }).data, 1);
    expect(staleShot.stale).toBe(true);
    expect(staleShot.text).toBe("新脚本第一句。新脚本第二句。");
    expect(staleShot.cues[0]?.text).toBe("先看承重测试。");

    mockState.calls.length = 0;
    const refreshed = await generate({
      action: "generate",
      shot_index: 1,
      provider: "test-tts",
    });
    expect(mockState.calls[0]?.text).toBe("新脚本第一句。新脚本第二句。");
    const shot = shotOf(refreshed.data.view, 1);
    expect(shot.stale).toBe(false);
    expect(shot.cues[0]?.text).toBe("新脚本第一句。");
    expect(shot.cues[1]?.end).toBe(4.2);
  });

  it("ffprobe 不可用时按字数估算时长", async () => {
    mockState.duration = null;
    const body = await generate({ action: "generate", shot_index: 3, provider: "test-tts" });
    const shot = shotOf(body.data.view, 3);
    expect(shot.duration_source).toBe("estimated");
    expect(shot.audio_duration_sec).toBeGreaterThan(0);
    expect(shot.cues[shot.cues.length - 1]?.end).toBe(10 + shot.audio_duration_sec);
  });

  it("失败镜头单独标记并可重试，不影响其他镜头", async () => {
    const beforePoints = (await findUserById(ownerId))?.points ?? 0;
    mockState.failTexts.add("一百二十斤站上去也不晃。");
    const first = await generate({ action: "generate", missing: true, provider: "test-tts" });
    expect(first.data.failed_shots).toBe(1);
    // 三镜预扣 30 点，失败的一镜退回 10 点。
    expect((await findUserById(ownerId))?.points).toBe(beforePoints - 20);
    const failed = shotOf(first.data.view, 2);
    expect(failed.status).toBe("failed");
    expect(failed.error).toContain("上游配音失败");
    expect(shotOf(first.data.view, 1).status).toBe("succeeded");
    expect(shotOf(first.data.view, 3).status).toBe("succeeded");
    const shot1 = shotOf(first.data.view, 1);

    mockState.failTexts.clear();
    const retried = await generate({
      action: "generate",
      shot_index: 2,
      provider: "test-tts",
    });
    expect(shotOf(retried.data.view, 2).status).toBe("succeeded");
    expect(shotOf(retried.data.view, 2).error).toBe("");
    expect(shotOf(retried.data.view, 1).audio_url).toBe(shot1.audio_url);
    expect((await findUserById(ownerId))?.points).toBe(beforePoints - 30);
  });

  it("BGM 可选择、调音量、替换与清除", async () => {
    const initial = await getAudio(ownerToken);
    const initialBody = (await initial.json()) as { data: ViralCloneAudioView };
    expect(initialBody.data.bgm_options.map((item) => item.title)).toEqual(
      expect.arrayContaining(["轻快鼓点", "温暖钢琴"]),
    );
    const [light, warm] = initialBody.data.bgm_options;

    const picked = await postAudio(ownerToken, {
      action: "set_bgm",
      bgm_id: light?.id,
      volume: 35,
    });
    expect(picked.status).toBe(200);
    let view = ((await picked.json()) as { data: { view: ViralCloneAudioView } }).data.view;
    expect(view.bgm).toMatchObject({ id: light?.id, title: light?.title, volume: 35 });

    const replaced = await postAudio(ownerToken, {
      action: "set_bgm",
      bgm_id: warm?.id,
      volume: 70,
    });
    view = ((await replaced.json()) as { data: { view: ViralCloneAudioView } }).data.view;
    expect(view.bgm).toMatchObject({ id: warm?.id, title: warm?.title, volume: 70 });

    const cleared = await postAudio(ownerToken, {
      action: "set_bgm",
      bgm_id: null,
      volume: 70,
    });
    view = ((await cleared.json()) as { data: { view: ViralCloneAudioView } }).data.view;
    expect(view.bgm).toBeNull();

    const invalid = await postAudio(ownerToken, {
      action: "set_bgm",
      bgm_id: 999_999,
      volume: 30,
    });
    expect(invalid.status).toBe(400);
    const rows = await audioRows();
    expect(rows).toHaveLength(1);
    expect((rows[0]?.output as { bgm_id: number | null }).bgm_id).toBeNull();
  });

  it("镜头时间轴按 5 秒顺序排列，字幕全局首尾相接", async () => {
    const body = await generate({ action: "generate", missing: true, provider: "test-tts" });
    const cues = body.data.view.cues;
    expect(cues.length).toBeGreaterThanOrEqual(3);
    for (let index = 1; index < cues.length; index += 1) {
      expect(cues[index]!.start).toBeGreaterThanOrEqual(cues[index - 1]!.end);
    }
    for (const shot of body.data.view.shots) {
      expect(shot.start).toBe((shot.index - 1) * SHOT_AUDIO_SECONDS);
      expect(shot.end).toBe(shot.index * SHOT_AUDIO_SECONDS);
      expect(shot.cues[0]?.start).toBe((shot.index - 1) * SHOT_AUDIO_SECONDS);
      expect(shot.cues[shot.cues.length - 1]?.end).toBe(
        (shot.index - 1) * SHOT_AUDIO_SECONDS + 4.2,
      );
    }
    expect(body.data.view.subtitle_srt.split("\n\n")).toHaveLength(cues.length);
  });
});
