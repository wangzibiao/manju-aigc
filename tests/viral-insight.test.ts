import { describe, expect, it } from "vitest";

import type { MediaUnderstandingResult } from "@/lib/media-understanding";
import {
  VIRAL_INSIGHT_SCHEMA_VERSION,
  buildViralInsightFromUnderstanding,
  validateViralInsight,
  type ViralInsightV1,
} from "@/lib/viral-insight";

function completeInsight(): ViralInsightV1 {
  return {
    type: "source_video",
    source: {
      platform: "douyin",
      duration: 6,
      url: "https://example.test/video.mp4",
      rights: "reference_only",
    },
    transcript: [
      { start: 0.5, end: 1.8, text: "别再买一坐就塌的椅子" },
      { start: 2.2, end: 3.8, text: "承重一百二十公斤" },
    ],
    shots: [
      {
        index: 1,
        start: 0,
        end: 2,
        shot_size: "近景",
        visual: "主播手持产品怼脸",
        text_overlay: "承重 120kg",
        role: "hook",
        emotion: "惊讶",
      },
      {
        index: 2,
        start: 2,
        end: 4,
        shot_size: "中景",
        visual: "产品承重测试",
        text_overlay: "",
        role: "demo",
        emotion: "紧张",
      },
    ],
    structure: ["痛点钩子", "产品露出", "暴力测试", "促单"],
    style: { palette: "暖色", pace: "快切", music: "鼓点" },
    product_transfer: {
      keep: ["结构", "节奏", "测试动作"],
      replace: ["品类", "卖点", "价格"],
    },
    risks: ["极限词"],
  };
}

function understanding(): MediaUnderstandingResult {
  return {
    type: "source_video",
    source: {
      url: "https://example.test/video.mp4",
      duration_sec: 6,
      width: 720,
      height: 1280,
      fps: 10,
      has_audio: true,
    },
    transcript: [
      { start_sec: 0.5, end_sec: 1.8, text: "第一句" },
      { start_sec: 2.2, end_sec: 3.8, text: "第二句" },
    ],
    transcript_text: "第一句\n第二句",
    transcript_status: "ok",
    transcript_timestamped: true,
    transcript_error: "",
    shots: [
      {
        index: 1,
        start_sec: 0,
        end_sec: 2,
        keyframe_url: "https://example.test/km-1.jpg",
        keyframe_time_sec: 0.5,
        narration: [],
        narration_text: "第一句",
        visual: {
          description: "主播手持产品怼脸",
          shot_size: "近景",
          scene: "居家",
          emotion: "惊讶",
          product: "折叠椅",
        },
        ocr: {
          text: "承重 120kg",
          items: ["承重 120kg"],
          blocks: [{ text: "承重 120kg", position: "左上" }],
          confidence: 0.92,
        },
        text_overlay: "承重 120kg",
        sources: { asr: "ok", vision: "ok", ocr: "ok" },
        status: "ok",
        degraded: false,
        errors: [],
      },
      {
        index: 2,
        start_sec: 2,
        end_sec: 4,
        keyframe_url: "https://example.test/km-2.jpg",
        keyframe_time_sec: 2.5,
        narration: [],
        narration_text: "第二句",
        visual: {
          description: "产品承重测试",
          shot_size: "中景",
          scene: "居家",
          emotion: "紧张",
          product: "折叠椅",
        },
        ocr: null,
        text_overlay: "",
        sources: { asr: "ok", vision: "ok", ocr: "ok" },
        status: "ok",
        degraded: false,
        errors: [],
      },
    ],
    ocr_text: "承重 120kg",
    status: "ok",
    metadata_only: false,
    coverage: { shots: 2, processed: 2, ok: 2, degraded: 0, failed: 0 },
    notes: [],
    understood_at: "2026-12-12T00:00:00.000Z",
  };
}

describe("viral_insight_v1 契约", () => {
  it("五块齐全的 Insight 校验为 ready", () => {
    const result = validateViralInsight(completeInsight());
    expect(VIRAL_INSIGHT_SCHEMA_VERSION).toBe("viral_insight_v1");
    expect(result.valid).toBe(true);
    expect(result.ready).toBe(true);
    expect(result.readiness).toBe("ready");
    expect(result.errors).toEqual([]);
    expect(result.value?.shots).toHaveLength(2);
  });

  it("缺少结构、风格、可替换项或风险时不可落库", () => {
    const payload = completeInsight() as unknown as Record<string, unknown>;
    delete payload.structure;
    delete payload.style;
    delete payload.product_transfer;
    delete payload.risks;
    const result = validateViralInsight(payload);
    expect(result.valid).toBe(false);
    expect(result.value).toBeNull();
    expect(result.errors.map((item) => item.path)).toEqual(
      expect.arrayContaining(["structure", "style", "product_transfer", "risks"]),
    );
  });

  it("分镜时间与序号错误会被拒绝", () => {
    const payload = completeInsight();
    payload.shots = [
      { ...payload.shots[0], start: 3, end: 1 },
      { ...payload.shots[1], index: 1 },
    ];
    const result = validateViralInsight(payload);
    expect(result.valid).toBe(false);
    expect(result.errors.map((item) => item.code)).toEqual(
      expect.arrayContaining(["shots.range", "shots.index_duplicate"]),
    );
  });

  it("分镜为空时不可作为下游 Recipe 输入", () => {
    const payload = completeInsight();
    payload.shots = [];
    const result = validateViralInsight(payload);
    expect(result.valid).toBe(false);
    expect(result.errors[0]?.code).toBe("shots.empty");
  });

  it("未提炼风格与结构时保留 draft，不伪造内容", () => {
    const payload = buildViralInsightFromUnderstanding(understanding());
    const result = validateViralInsight(payload);
    expect(result.valid).toBe(true);
    expect(result.ready).toBe(false);
    expect(result.readiness).toBe("draft");
    expect(payload.structure).toEqual([]);
    expect(payload.risks).toEqual([]);
    expect(payload.shots[0]).toMatchObject({
      index: 1,
      start: 0,
      end: 2,
      shot_size: "近景",
      visual: "主播手持产品怼脸",
      text_overlay: "承重 120kg",
      emotion: "惊讶",
    });
  });

  it("外部提炼结果覆盖后可以直接 ready", () => {
    const source = completeInsight();
    const payload = buildViralInsightFromUnderstanding(understanding(), {
      platform: "douyin",
      overrides: {
        structure: source.structure,
        style: source.style,
        product_transfer: source.product_transfer,
        risks: source.risks,
      },
    });
    const result = validateViralInsight(payload);
    expect(result.ready).toBe(true);
    expect(payload.source.platform).toBe("douyin");
    expect(payload.transcript[0]).toEqual({ start: 0.5, end: 1.8, text: "第一句" });
  });
});
