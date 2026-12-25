import { describe, expect, it, vi } from "vitest";

import type { MediaUnderstandingResult } from "@/lib/media-understanding";
import { buildViralInsightFromUnderstanding, validateViralInsight } from "@/lib/viral-insight";
import {
  buildInsightExtractionPrompt,
  extractInsightContent,
  normalizeInsightExtraction,
} from "@/server/insight-extraction";

function understanding(
  overrides: Partial<MediaUnderstandingResult> = {},
): MediaUnderstandingResult {
  return {
    type: "source_video",
    source: {
      url: "https://example.test/viral.mp4",
      duration_sec: 6,
      width: 720,
      height: 1280,
      fps: 10,
      has_audio: true,
    },
    transcript: [
      { start_sec: 0.5, end_sec: 1.8, text: "别再买一坐就塌的椅子" },
      { start_sec: 2.2, end_sec: 3.8, text: "承重一百二十公斤" },
    ],
    transcript_text: "别再买一坐就塌的椅子\n承重一百二十公斤",
    transcript_status: "ok",
    transcript_timestamped: true,
    transcript_error: "",
    shots: [
      {
        index: 1,
        start_sec: 0,
        end_sec: 2,
        keyframe_url: "https://example.test/frame-1.jpg",
        keyframe_time_sec: 0.5,
        narration: [],
        narration_text: "别再买一坐就塌的椅子",
        visual: {
          description: "主播手持折叠椅怼脸",
          shot_size: "近景",
          scene: "居家",
          emotion: "惊讶",
          product: "折叠椅",
        },
        ocr: {
          text: "限时价 39.9",
          items: ["限时价 39.9"],
          blocks: [],
          confidence: 0.9,
        },
        text_overlay: "限时价 39.9",
        sources: { asr: "ok", vision: "ok", ocr: "ok" },
        status: "ok",
        degraded: false,
        errors: [],
      },
      {
        index: 2,
        start_sec: 2,
        end_sec: 4,
        keyframe_url: "https://example.test/frame-2.jpg",
        keyframe_time_sec: 2.5,
        narration: [],
        narration_text: "承重一百二十公斤",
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
    ocr_text: "限时价 39.9",
    status: "ok",
    metadata_only: false,
    coverage: { shots: 2, processed: 2, ok: 2, degraded: 0, failed: 0 },
    notes: [],
    understood_at: "2026-12-13T00:00:00.000Z",
    ...overrides,
  };
}

function fullExtractionData(): Record<string, unknown> {
  return {
    structure: ["痛点钩子", "产品露出", "暴力测试", "促单"],
    style: { palette: "暖色", pace: "快切", music: "鼓点" },
    product_transfer: {
      keep: ["结构", "节奏", "测试动作"],
      replace: ["品类", "卖点", "价格"],
    },
    risks: ["极限词"],
  };
}

describe("归一化提炼结果", () => {
  it("支持中文键名并去重", () => {
    const content = normalizeInsightExtraction({
      结构: ["痛点钩子", "产品露出", "痛点钩子"],
      风格: { 主色调: "暖色", 节奏: "快切", 音乐: "鼓点" },
      可替换: { 保留: ["结构"], 替换: ["品类"] },
      风险: ["极限词"],
    });
    expect(content).toEqual({
      structure: ["痛点钩子", "产品露出"],
      style: { palette: "暖色", pace: "快切", music: "鼓点" },
      product_transfer: { keep: ["结构"], replace: ["品类"] },
      risks: ["极限词"],
    });
  });

  it("空结果返回 null，不伪造内容", () => {
    expect(normalizeInsightExtraction(null)).toBeNull();
    expect(normalizeInsightExtraction({})).toBeNull();
    expect(normalizeInsightExtraction({ structure: [], risks: [] })).toBeNull();
  });
});

describe("提炼分镜结构与风险", () => {
  it("提炼完整时覆盖契约并可标记 ready", async () => {
    const extract = vi.fn(async () => ({ raw: "{}", data: fullExtractionData() }));
    const result = await extractInsightContent(understanding(), {
      userId: 7,
      deps: { extract },
    });

    expect(result.note).toBe("");
    expect(result.content?.structure).toEqual(["痛点钩子", "产品露出", "暴力测试", "促单"]);

    const payload = buildViralInsightFromUnderstanding(understanding(), {
      platform: "douyin",
      overrides: result.content ?? undefined,
    });
    const validation = validateViralInsight(payload);
    expect(validation.ready).toBe(true);
  });

  it("提示词包含逐镜画面、口播与画面文字", () => {
    const prompt = buildInsightExtractionPrompt(understanding());
    expect(prompt.user).toContain("分镜理解");
    expect(prompt.user).toContain("画面:主播手持折叠椅怼脸");
    expect(prompt.user).toContain("口播:别再买一坐就塌的椅子");
    expect(prompt.user).toContain("画面文字:限时价 39.9");
    expect(prompt.system).toContain("只输出 JSON");
  });

  it("未配置文案模型时返回说明并保留草稿", async () => {
    const result = await extractInsightContent(understanding(), {
      userId: 7,
      deps: { extract: vi.fn(async () => null) },
    });
    expect(result.content).toBeNull();
    expect(result.note).toContain("未配置文案模型");
  });

  it("调用失败或返回非 JSON 时降级，不抛错", async () => {
    const failed = await extractInsightContent(understanding(), {
      userId: 7,
      deps: {
        extract: vi.fn(async () => {
          throw new Error("模型超时");
        }),
      },
    });
    expect(failed.content).toBeNull();
    expect(failed.note).toContain("提炼失败");
    expect(failed.note).toContain("模型超时");

    const invalid = await extractInsightContent(understanding(), {
      userId: 7,
      deps: { extract: vi.fn(async () => ({ raw: "不是 JSON", data: null })) },
    });
    expect(invalid.content).toBeNull();
    expect(invalid.note).toContain("不是有效 JSON");
  });

  it("提炼不完整时保留已得字段并说明缺少项", async () => {
    const result = await extractInsightContent(understanding(), {
      userId: 7,
      deps: {
        extract: vi.fn(async () => ({
          raw: "{}",
          data: { structure: ["痛点钩子"], risks: ["极限词"] },
        })),
      },
    });
    expect(result.content?.structure).toEqual(["痛点钩子"]);
    expect(result.note).toContain("缺少风格、可替换项");
  });

  it("仅元数据时跳过提炼，不调用模型", async () => {
    const extract = vi.fn(async () => ({ raw: "{}", data: fullExtractionData() }));
    const result = await extractInsightContent(
      understanding({
        metadata_only: true,
        shots: understanding().shots.map((shot) => ({
          ...shot,
          narration_text: "",
          visual: null,
          ocr: null,
          text_overlay: "",
        })),
      }),
      { userId: 7, deps: { extract } },
    );
    expect(extract).not.toHaveBeenCalled();
    expect(result.content).toBeNull();
    expect(result.note).toContain("仅元数据");
  });
});
