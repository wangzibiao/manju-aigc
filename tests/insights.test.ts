import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GET as getInsightRoute, POST as createInsightRoute } from "@/app/api/front/insights/route";
import { GET as getInsightByIdRoute } from "@/app/api/front/insights/[id]/route";
import { POST as validateInsightRoute } from "@/app/api/front/insights/validate/route";
import type { MediaUnderstandingResult } from "@/lib/media-understanding";
import type { ViralInsightV1 } from "@/lib/viral-insight";
import {
  InsightError,
  createInsight,
  createInsightFromUnderstanding,
  getInsight,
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
      url: `https://example.test/${ctx.suffix}/video.mp4`,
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
        end: 4,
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

function metadataOnlyUnderstanding(): MediaUnderstandingResult {
  const shot = (index: number, start: number, end: number) => ({
    index,
    start_sec: start,
    end_sec: end,
    keyframe_url: null,
    keyframe_time_sec: null,
    narration: [],
    narration_text: "",
    visual: null,
    ocr: null,
    text_overlay: "",
    sources: { asr: "failed" as const, vision: "failed" as const, ocr: "failed" as const },
    status: "failed" as const,
    degraded: true,
    errors: ["口播转写失败：转写服务不可用", "画面理解失败：视觉服务不可用"],
  });
  return {
    type: "source_video",
    source: {
      url: `https://example.test/${ctx.suffix}/metadata-only.mp4`,
      duration_sec: 4,
      has_audio: true,
    },
    transcript: [],
    transcript_text: "",
    transcript_status: "failed",
    transcript_timestamped: false,
    transcript_error: "转写服务不可用",
    shots: [shot(1, 0, 2), shot(2, 2, 4)],
    ocr_text: "",
    status: "failed",
    metadata_only: true,
    coverage: { shots: 2, processed: 2, ok: 0, degraded: 0, failed: 2 },
    notes: [
      "理解失败：未获得可对齐到分镜的口播或画面内容，仅保留原片与分镜元数据，未生成结构、风格与风险",
    ],
    understood_at: "2026-12-13T00:00:00.000Z",
  };
}

function authed(token: string, body: unknown): Request {  return new Request("http://localhost/api/front/insights", {
    method: "POST",
    headers: { "content-type": "application/json", "x-user-token": token },
    body: JSON.stringify(body),
  });
}

beforeAll(async () => {
  const owner = await ctx.createUser("insight_owner");
  const stranger = await ctx.createUser("insight_stranger");
  ownerId = owner.id;
  strangerId = stranger.id;
  ownerToken = await issueUserSession(ownerId);
  strangerToken = await issueUserSession(strangerId);
});

afterAll(async () => {
  await ctx.cleanup();
});

describe("insights 接口与会话隔离", () => {
  it("未登录不能写入或校验", async () => {
    const create = await createInsightRoute(
      new Request("http://localhost/api/front/insights", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ payload: payload() }),
      }),
    );
    const validate = await validateInsightRoute(
      new Request("http://localhost/api/front/insights/validate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ payload: payload() }),
      }),
    );
    expect(create.status).toBe(401);
    expect(validate.status).toBe(401);
  });

  it("五块齐全的 Insight 可落库、可读取且他人不可见", async () => {
    const response = await createInsightRoute(
      authed(ownerToken, { payload: payload(), confidence: 0.9 }),
    );
    expect(response.status).toBe(200);
    const created = (await response.json()) as {
      data: { insight: { id: number; status: string; schema_version: string; confidence: number } };
    };
    expect(created.data.insight.status).toBe("ready");
    expect(created.data.insight.schema_version).toBe("viral_insight_v1");
    expect(created.data.insight.confidence).toBe(0.9);

    const detail = await getInsightByIdRoute(
      new Request(`http://localhost/api/front/insights/${created.data.insight.id}`, {
        headers: { "x-user-token": ownerToken },
      }),
      { params: Promise.resolve({ id: String(created.data.insight.id) }) },
    );
    expect(detail.status).toBe(200);

    const strangerDetail = await getInsightByIdRoute(
      new Request(`http://localhost/api/front/insights/${created.data.insight.id}`, {
        headers: { "x-user-token": strangerToken },
      }),
      { params: Promise.resolve({ id: String(created.data.insight.id) }) },
    );
    expect(strangerDetail.status).toBe(404);

    const list = await getInsightRoute(
      new Request("http://localhost/api/front/insights?status=ready", {
        headers: { "x-user-token": ownerToken },
      }),
    );
    const listed = (await list.json()) as { data: { items: { id: number }[]; total: number } };
    expect(listed.data.items.some((item) => item.id === created.data.insight.id)).toBe(true);
    expect(listed.data.total).toBeGreaterThan(0);
  });

  it("结构错误拒绝落库，五块不完整不能标记 ready", async () => {
    await expect(createInsight(ownerId, { payload: { type: "source_video" } })).rejects.toBeInstanceOf(
      InsightError,
    );

    const incomplete = payload();
    incomplete.structure = [];
    incomplete.style = { palette: "", pace: "", music: "" };
    incomplete.product_transfer = { keep: [], replace: [] };
    await expect(
      createInsight(ownerId, { payload: incomplete, status: "ready" }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("校验接口返回 ready/draft 状态与问题清单", async () => {
    const response = await validateInsightRoute(authed(ownerToken, { payload: payload() }));
    const body = (await response.json()) as {
      data: { valid: boolean; ready: boolean; readiness: string };
    };
    expect(body.data.valid).toBe(true);
    expect(body.data.ready).toBe(true);
    expect(body.data.readiness).toBe("ready");
  });

  it("已落库的 Insight 可按用户读取", async () => {
    const created = await createInsight(ownerId, { payload: payload() });
    const loaded = await getInsight(ownerId, created.insight.id);
    expect(loaded.payload.shots).toHaveLength(2);
    expect(loaded.source_url).toBe(payload().source.url);
  });

  it("理解失败时只保存仅元数据草稿，不伪造画面、口播或结构", async () => {
    const created = await createInsightFromUnderstanding(ownerId, metadataOnlyUnderstanding());
    expect(created.insight.status).toBe("draft");
    expect(created.insight.confidence).toBe(0);
    expect(created.insight.evidence.metadata_only).toBe(true);
    expect(created.insight.evidence.notes).toContain(
      "理解失败：未获得可对齐到分镜的口播或画面内容，仅保留原片与分镜元数据，未生成结构、风格与风险",
    );

    const payload = created.insight.payload;
    expect(payload.transcript).toEqual([]);
    expect(payload.structure).toEqual([]);
    expect(payload.style).toEqual({ palette: "", pace: "", music: "" });
    expect(payload.product_transfer).toEqual({ keep: [], replace: [] });
    expect(payload.risks).toEqual([]);
    expect(
      payload.shots.every(
        (shot) => !shot.visual && !shot.text_overlay && !shot.role && !shot.emotion,
      ),
    ).toBe(true);
  });
});
