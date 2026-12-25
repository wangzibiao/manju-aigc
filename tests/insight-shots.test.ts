import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GET as getShotsRoute } from "@/app/api/front/insights/[id]/shots/route";
import { GET as getShotRoute } from "@/app/api/front/insights/[id]/shots/[index]/route";
import type { MediaUnderstandingResult } from "@/lib/media-understanding";
import type { ViralInsightV1 } from "@/lib/viral-insight";
import {
  createInsight,
  createInsightFromUnderstanding,
  getInsight,
  getInsightShotTimeline,
} from "@/server/insights";
import { issueUserSession } from "@/server/user-store";
import { TestContext } from "./helpers";

const ctx = new TestContext();
let ownerId = 0;
let strangerId = 0;
let ownerToken = "";
let strangerToken = "";

function payload(): ViralInsightV1 {
  return {
    type: "source_video",
    source: {
      platform: "douyin",
      duration: 6,
      url: "https://example.test/source.mp4",
      rights: "reference_only",
    },
    transcript: [{ start: 0.5, end: 1.8, text: "第一句" }],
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
    structure: ["痛点钩子", "产品露出", "测试", "促单"],
    style: { palette: "暖色", pace: "快切", music: "鼓点" },
    product_transfer: { keep: ["结构", "节奏"], replace: ["品类", "卖点"] },
    risks: ["极限词"],
  };
}

function evidence() {
  return {
    source_url: "https://example.test/source.mp4",
    understood_at: "2026-12-12T00:00:00.000Z",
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

beforeAll(async () => {
  const owner = await ctx.createUser("shot_owner");
  const stranger = await ctx.createUser("shot_stranger");
  ownerId = owner.id;
  strangerId = stranger.id;
  ownerToken = await issueUserSession(ownerId);
  strangerToken = await issueUserSession(strangerId);
});

afterAll(async () => {
  await ctx.cleanup();
});

describe("时间戳对齐分镜", () => {
  it("落库时写入原片片段引用，可按镜头定位时间段", async () => {
    const created = await createInsight(ownerId, { payload: payload(), evidence: evidence() });
    const loaded = await getInsight(ownerId, created.insight.id);
    const timeline = loaded.evidence.timeline as {
      within_tolerance: boolean;
      tolerance_sec: number;
      shots: { index: number; fragment_url: string; start: number; end: number }[];
    };

    expect(timeline.within_tolerance).toBe(true);
    expect(timeline.tolerance_sec).toBe(0.5);
    expect(timeline.shots[1]).toMatchObject({
      index: 2,
      start: 2,
      end: 4.125,
      fragment_url: "https://example.test/source.mp4#t=2,4.125",
    });

    const response = await getShotsRoute(
      new Request(`http://localhost/api/front/insights/${created.insight.id}/shots`, {
        headers: { "x-user-token": ownerToken },
      }),
      { params: Promise.resolve({ id: String(created.insight.id) }) },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: {
        tolerance_sec: number;
        within_tolerance: boolean;
        shots: {
          index: number;
          keyframe_url: string | null;
          duration_sec: number;
          clip: { fragment_url: string; url: string; start: number; end: number };
        }[];
      };
    };
    expect(body.data.tolerance_sec).toBe(0.5);
    expect(body.data.within_tolerance).toBe(true);
    expect(body.data.shots[0]).toMatchObject({
      index: 1,
      keyframe_url: "https://example.test/frame-1.jpg",
      duration_sec: 2,
      clip: {
        url: "https://example.test/source.mp4",
        start: 0,
        end: 2,
        fragment_url: "https://example.test/source.mp4#t=0,2",
      },
    });
  });

  it("单个分镜接口返回可点击定位的原片区间", async () => {
    const created = await createInsight(ownerId, { payload: payload(), evidence: evidence() });
    const response = await getShotRoute(
      new Request(
        `http://localhost/api/front/insights/${created.insight.id}/shots/2`,
        { headers: { "x-user-token": ownerToken } },
      ),
      {
        params: Promise.resolve({ id: String(created.insight.id), index: "2" }),
      },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: {
        source: { url: string; duration: number; rights: string };
        shot: {
          index: number;
          start: number;
          end: number;
          keyframe_time_sec: number;
          clip: { fragment_url: string };
        };
      };
    };
    expect(body.data.source).toEqual({
      url: "https://example.test/source.mp4",
      duration: 6,
      rights: "reference_only",
    });
    expect(body.data.shot).toMatchObject({
      index: 2,
      start: 2,
      end: 4.125,
      keyframe_time_sec: 2.5,
      clip: { fragment_url: "https://example.test/source.mp4#t=2,4.125" },
    });
  });

  it("从理解结果落库时保留关键帧与原片分镜区间", async () => {
    const understanding: MediaUnderstandingResult = {
      type: "source_video",
      source: {
        url: "https://example.test/understood.mp4",
        duration_sec: 4.5,
        has_audio: false,
      },
      transcript: [],
      transcript_text: "",
      transcript_status: "missing",
      transcript_timestamped: false,
      transcript_error: "",
      shots: [
        {
          index: 1,
          start_sec: 0.1234,
          end_sec: 2.2222,
          keyframe_url: "https://example.test/understood-frame.jpg",
          keyframe_time_sec: 0.5,
          narration: [],
          narration_text: "",
          visual: {
            description: "主播展示商品",
            shot_size: "近景",
            scene: "室内",
            emotion: "自然",
            product: "冰丝防晒开衫",
          },
          ocr: null,
          text_overlay: "",
          sources: { asr: "missing", vision: "ok", ocr: "ok" },
          status: "degraded",
          degraded: true,
          errors: [],
        },
      ],
      ocr_text: "",
      status: "degraded",
      metadata_only: false,
      coverage: { shots: 1, processed: 1, ok: 0, degraded: 1, failed: 0 },
      notes: [],
      understood_at: "2026-12-12T00:00:00.000Z",
    };

    const created = await createInsightFromUnderstanding(ownerId, understanding);
    const timeline = await getInsightShotTimeline(ownerId, created.insight.id);
    expect(timeline.within_tolerance).toBe(true);
    expect(timeline.shots[0]).toMatchObject({
      index: 1,
      start: 0.123,
      end: 2.222,
      keyframe_url: "https://example.test/understood-frame.jpg",
      clip: {
        fragment_url: "https://example.test/understood.mp4#t=0.123,2.222",
        duration_sec: 2.099,
      },
    });
  });

  it("按用户隔离，未登录 401，越权或缺失分镜 404", async () => {
    const created = await createInsight(ownerId, { payload: payload(), evidence: evidence() });
    const timeline = await getInsightShotTimeline(ownerId, created.insight.id);
    expect(timeline.shots).toHaveLength(2);

    const anonymous = await getShotsRoute(
      new Request(`http://localhost/api/front/insights/${created.insight.id}/shots`),
      { params: Promise.resolve({ id: String(created.insight.id) }) },
    );
    expect(anonymous.status).toBe(401);

    const stranger = await getShotsRoute(
      new Request(`http://localhost/api/front/insights/${created.insight.id}/shots`, {
        headers: { "x-user-token": strangerToken },
      }),
      { params: Promise.resolve({ id: String(created.insight.id) }) },
    );
    expect(stranger.status).toBe(404);

    const missing = await getShotRoute(
      new Request(
        `http://localhost/api/front/insights/${created.insight.id}/shots/9`,
        { headers: { "x-user-token": ownerToken } },
      ),
      {
        params: Promise.resolve({ id: String(created.insight.id), index: "9" }),
      },
    );
    expect(missing.status).toBe(404);
  });
});
