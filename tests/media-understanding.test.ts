import { describe, expect, it, vi } from "vitest";

import { POST as understandRoute } from "@/app/api/front/media/understand/route";
import type { MediaProcessingResult } from "@/lib/media-processing";
import type { TranscriptionResult } from "@/lib/media-understanding";
import {
  normalizeFrameAnalysis,
  understandVideoMedia,
  type MediaUnderstandingDeps,
} from "@/server/media-understanding";

function processing(overrides: Partial<MediaProcessingResult> = {}): MediaProcessingResult {
  return {
    source_url: "https://example.test/video.mp4",
    duration_sec: 6,
    width: 720,
    height: 1280,
    fps: 10,
    has_audio: true,
    audio: {
      url: "https://example.test/audio.m4a",
      mime: "audio/mp4",
      size: 1024,
    },
    cover: {
      time_sec: 0.3,
      url: "https://example.test/cover.jpg",
    },
    shots: [
      { index: 1, start_sec: 0, end_sec: 2 },
      { index: 2, start_sec: 2, end_sec: 4 },
      { index: 3, start_sec: 4, end_sec: 6 },
    ],
    keyframes: [
      { index: 1, time_sec: 0.5, shot_index: 1, url: "https://example.test/frame-1.jpg" },
      { index: 2, time_sec: 2.5, shot_index: 2, url: "https://example.test/frame-2.jpg" },
      { index: 3, time_sec: 4.5, shot_index: 3, url: "https://example.test/frame-3.jpg" },
    ],
    scene_threshold: 0.32,
    notes: [],
    processed_at: "2026-12-12T00:00:00.000Z",
    ...overrides,
  };
}

function timedTranscript(): TranscriptionResult {
  return {
    text: "第一句\n第二句\n第三句",
    timestamped: true,
    segments: [
      { start_sec: 0.5, end_sec: 1.8, text: "第一句" },
      { start_sec: 2.2, end_sec: 3.8, text: "第二句" },
      { start_sec: 4.1, end_sec: 5.7, text: "第三句" },
    ],
  };
}

function frameData(overrides: Record<string, unknown> = {}): { raw: string; data: Record<string, unknown> } {
  return {
    raw: "{}",
    data: {
      visual: "主播手持防晒开衫站在窗边",
      shot_size: "近景",
      scene: "居家",
      emotion: "自然",
      product: "冰丝防晒开衫",
      text_overlay: ["限时价 39.9"],
      text_blocks: [{ text: "限时价 39.9", position: "左上" }],
      ocr_confidence: 0.92,
      ...overrides,
    },
  };
}

describe("视频理解接口", () => {
  it("未登录直接拒绝", async () => {
    const response = await understandRoute(
      new Request("http://localhost/api/front/media/understand", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: "https://example.test/video.mp4" }),
      }),
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ code: 401 });
  });
});

describe("归一化逐帧理解结果", () => {
  it("支持中文键名并合并画面文字与文字块", () => {
    const analysis = normalizeFrameAnalysis({
      画面: "厨房台面上的产品特写",
      景别: "特写",
      场景: "厨房",
      情绪: "惊讶",
      商品: "不粘锅",
      画面文字: ["不怕刮"],
      文字块: [{ 文字: "不怕刮", 位置: "右下" }],
      文字置信度: 88,
    });

    expect(analysis).toMatchObject({
      visual: "厨房台面上的产品特写",
      shot_size: "特写",
      scene: "厨房",
      emotion: "惊讶",
      product: "不粘锅",
      text_overlay: ["不怕刮"],
      text_blocks: [{ text: "不怕刮", position: "右下" }],
      ocr_confidence: 0.88,
    });
  });
});

describe("按镜头融合 ASR、视觉与 OCR", () => {
  it("按时间戳拆分口播，并把单镜视觉失败降级为该镜缺少画面", async () => {
    const analyzeFrame = vi.fn(async (imageUrl: string) => {
      if (imageUrl.endsWith("frame-2.jpg")) throw new Error("视觉服务超时");
      if (imageUrl.endsWith("frame-3.jpg")) {
        return frameData({ text_overlay: [], text_blocks: [], ocr_confidence: 0, visual: "产品平放在桌面" });
      }
      return frameData();
    });
    const deps: Partial<MediaUnderstandingDeps> = {
      transcribe: vi.fn(async () => timedTranscript()),
      analyzeFrame,
    };

    const result = await understandVideoMedia(processing(), {
      userId: 7,
      deps,
    });

    expect(result.transcript_status).toBe("ok");
    expect(result.transcript_timestamped).toBe(true);
    expect(result.transcript).toHaveLength(3);
    expect(result.status).toBe("degraded");
    expect(result.coverage).toMatchObject({ shots: 3, processed: 3, ok: 2, degraded: 1, failed: 0 });

    const [first, second, third] = result.shots;
    expect(first.narration).toEqual([{ start_sec: 0.5, end_sec: 1.8, text: "第一句" }]);
    expect(first.narration_text).toBe("第一句");
    expect(first.visual).toMatchObject({
      description: "主播手持防晒开衫站在窗边",
      shot_size: "近景",
      product: "冰丝防晒开衫",
    });
    expect(first.ocr).toMatchObject({ text: "限时价 39.9", items: ["限时价 39.9"], confidence: 0.92 });
    expect(first.sources).toEqual({ asr: "ok", vision: "ok", ocr: "ok" });
    expect(first.status).toBe("ok");
    expect(first.degraded).toBe(false);

    expect(second.narration[0]).toMatchObject({ start_sec: 2.2, end_sec: 3.8, text: "第二句" });
    expect(second.visual).toBeNull();
    expect(second.ocr).toBeNull();
    expect(second.sources.vision).toBe("failed");
    expect(second.status).toBe("degraded");
    expect(second.errors).toContain("画面理解失败：视觉服务超时");

    expect(third.narration[0]).toMatchObject({ start_sec: 4.1, end_sec: 5.7, text: "第三句" });
    expect(third.ocr).toMatchObject({ text: "", items: [] });
    expect(third.sources.ocr).toBe("ok");
    expect(third.status).toBe("ok");
    expect(result.ocr_text).toBe("限时价 39.9");

    expect(analyzeFrame).toHaveBeenCalledTimes(3);
    const contexts = analyzeFrame.mock.calls.map(([url]) => url);
    expect(contexts).toEqual([
      "https://example.test/frame-1.jpg",
      "https://example.test/frame-2.jpg",
      "https://example.test/frame-3.jpg",
    ]);
  });

  it("ASR 失败时保留逐镜视觉结果并标记降级", async () => {
    const result = await understandVideoMedia(processing(), {
      userId: 7,
      deps: {
        transcribe: vi.fn(async () => {
          throw new Error("转写超时");
        }),
        analyzeFrame: vi.fn(async () => frameData()),
      },
    });

    expect(result.transcript_status).toBe("failed");
    expect(result.transcript_error).toBe("转写超时");
    expect(result.transcript).toEqual([]);
    expect(result.status).toBe("degraded");
    expect(result.shots.every((shot) => shot.status === "degraded")).toBe(true);
    expect(result.shots[0].narration).toEqual([]);
    expect(result.shots[0].visual?.description).toContain("防晒开衫");
    expect(result.shots[0].errors).toContain("口播转写失败：转写超时");
  });

  it("未配置视觉服务时只保留口播，不伪造画面结果", async () => {
    const result = await understandVideoMedia(processing(), {
      userId: 7,
      deps: {
        transcribe: vi.fn(async () => timedTranscript()),
        analyzeFrame: vi.fn(async () => null),
      },
    });

    expect(result.status).toBe("degraded");
    expect(result.shots.every((shot) => shot.visual === null && shot.ocr === null)).toBe(true);
    expect(result.shots.every((shot) => shot.sources.vision === "missing")).toBe(true);
    expect(result.shots.every((shot) => shot.narration.length === 1)).toBe(true);
    expect(result.notes).toContain("后台未配置视觉理解服务，画面理解已降级");
  });

  it("超过镜头理解上限时明确跳过并降级", async () => {
    const analyzeFrame = vi.fn(async () => frameData());
    const result = await understandVideoMedia(processing(), {
      userId: 7,
      maxShots: 1,
      deps: {
        transcribe: vi.fn(async () => timedTranscript()),
        analyzeFrame,
      },
    });

    expect(analyzeFrame).toHaveBeenCalledTimes(1);
    expect(result.coverage).toMatchObject({ shots: 3, processed: 1, ok: 1, degraded: 2 });
    expect(result.shots[0].status).toBe("ok");
    expect(result.shots[1].sources.vision).toBe("skipped");
    expect(result.shots[1].status).toBe("degraded");
    expect(result.shots[1].narration[0].text).toBe("第二句");
    expect(result.shots[1].errors).toContain("超出单次理解镜头上限（1），未做画面理解");
  });

  it("无音轨时不调用 ASR，视觉成功仍视为完整结果", async () => {
    const transcribe = vi.fn(async () => timedTranscript());
    const result = await understandVideoMedia(
      processing({ has_audio: false, audio: null }),
      {
        userId: 7,
        deps: {
          transcribe,
          analyzeFrame: vi.fn(async () => frameData()),
        },
      },
    );

    expect(transcribe).not.toHaveBeenCalled();
    expect(result.transcript_status).toBe("missing");
    expect(result.status).toBe("ok");
    expect(result.shots.every((shot) => shot.status === "ok")).toBe(true);
    expect(result.shots[0].sources.asr).toBe("missing");
    expect(result.notes).toContain("视频无音轨，未执行口播转写");
  });

  it("转写只有纯文本没有时间戳时，不向镜头编造口播", async () => {
    const result = await understandVideoMedia(processing(), {
      userId: 7,
      deps: {
        transcribe: vi.fn(async () => ({ text: "整段口播", segments: [], timestamped: false })),
        analyzeFrame: vi.fn(async () => frameData()),
      },
    });

    expect(result.transcript_status).toBe("ok");
    expect(result.transcript_timestamped).toBe(false);
    expect(result.transcript).toEqual([]);
    expect(result.transcript_text).toBe("整段口播");
    expect(result.shots.every((shot) => shot.narration.length === 0)).toBe(true);
    expect(result.shots.every((shot) => shot.sources.asr === "missing")).toBe(true);
    expect(result.shots.every((shot) => shot.status === "degraded")).toBe(true);
    expect(result.notes).toContain("转写结果缺少时间戳，未按镜头拆分口播");
  });

  it("ASR 与视觉都不可用时明确降级为仅元数据", async () => {
    const result = await understandVideoMedia(processing(), {
      userId: 7,
      deps: {
        transcribe: vi.fn(async () => {
          throw new Error("转写服务不可用");
        }),
        analyzeFrame: vi.fn(async () => {
          throw new Error("视觉服务不可用");
        }),
      },
    });

    expect(result.status).toBe("failed");
    expect(result.metadata_only).toBe(true);
    expect(result.coverage).toMatchObject({ shots: 3, processed: 3, ok: 0, degraded: 0, failed: 3 });
    expect(
      result.shots.every((shot) => !shot.visual && !shot.narration_text && !shot.text_overlay),
    ).toBe(true);
    expect(result.shots.every((shot) => shot.status === "failed")).toBe(true);
    expect(result.notes).toContain(
      "理解失败：未获得可对齐到分镜的口播或画面内容，仅保留原片与分镜元数据，未生成结构、风格与风险",
    );
  });

  it("同一输入重复理解，除理解时间外结果完全一致", async () => {
    const deps: Partial<MediaUnderstandingDeps> = {
      transcribe: vi.fn(async () => timedTranscript()),
      analyzeFrame: vi.fn(async () => frameData()),
    };

    const first = await understandVideoMedia(processing(), { userId: 7, deps });
    const second = await understandVideoMedia(processing(), { userId: 7, deps });
    const { understood_at: firstAt, ...firstRest } = first;
    const { understood_at: secondAt, ...secondRest } = second;

    expect(firstAt).not.toBe("");
    expect(secondAt).not.toBe("");
    expect(secondRest).toEqual(firstRest);
    expect(first.metadata_only).toBe(false);
    expect(second.metadata_only).toBe(false);
  });
});
