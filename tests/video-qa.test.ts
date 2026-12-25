import { describe, expect, it, vi } from "vitest";

import {
  buildVideoQaReport,
  computeFirstPass,
  withHumanReview,
  type VideoQaHumanReview,
} from "@/lib/video-qa";
import { inspectVideoQa } from "@/server/production/video-qa";

const mockState = vi.hoisted(() => ({
  vision: null as Record<string, unknown> | null,
  error: "",
  contexts: [] as ({ runId?: number | null } | undefined)[],
}));

vi.mock("@/server/ai", () => ({
  optionalScene: vi.fn(
    async (_scene: string, _run: unknown, context?: { runId?: number | null }) => {
      mockState.contexts.push(context);
      if (mockState.error) throw new Error(mockState.error);
      return mockState.vision;
    },
  ),
  chatCompletion: vi.fn(async () => "{}"),
  parseJsonLoose: vi.fn(() => null),
}));

vi.mock("@/server/production/video-frames", () => ({
  sampleShotFrames: vi.fn(async (input: { shots: { index: number }[] }) => ({
    frames: input.shots.map((shot) => ({
      index: shot.index,
      url: `/api/media/video-qa/shot-${shot.index}.jpg`,
    })),
    missed: [] as number[],
  })),
}));

vi.mock("@/server/storage", () => ({
  absoluteMediaUrls: vi.fn(async (urls: string[]) => urls),
}));

const frames = [1, 2, 3].map((index) => ({
  index,
  frame_url: `/api/media/video-qa/shot-${index}.jpg`,
}));

function shotPayload(overrides: Record<number, Record<string, unknown>> = {}) {
  return {
    shots: [1, 2, 3].map((index) => ({
      index,
      consistency: { passed: true, score: 90, issues: [] },
      text: { passed: true, issues: [] },
      person: { present: false, passed: true, issues: [] },
      ...overrides[index],
    })),
    note: "逐镜检查完成",
  };
}

describe("video qa report", () => {
  it("定位到镜：第 2 镜商品不一致时整体不通过", () => {
    const report = buildVideoQaReport({
      shots: frames,
      vision: shotPayload({
        2: {
          consistency: { passed: false, score: 30, issues: ["颜色明显偏色"] },
          note: "颜色偏色",
        },
      }),
      hasReference: true,
      video_url: "/api/media/final.mp4",
    });
    expect(report.status).toBe("failed");
    expect(report.vision).toBe(true);
    const consistency = report.checks.find((check) => check.id === "consistency")!;
    expect(consistency.status).toBe("failed");
    expect(consistency.failed_shots).toEqual([2]);
    expect(report.shots.find((shot) => shot.index === 2)?.note).toContain("颜色明显偏色");
    expect(report.shots.find((shot) => shot.index === 1)?.status).toBe("passed");
  });

  it("人物缺席不算异常；文字乱码按镜定位", () => {
    const report = buildVideoQaReport({
      shots: frames,
      vision: shotPayload({
        3: { text: { passed: false, issues: ["花字乱码"] }, note: "花字乱码" },
      }),
      hasReference: true,
      video_url: "/api/media/final.mp4",
    });
    const person = report.checks.find((check) => check.id === "person")!;
    expect(person.status).toBe("passed");
    const text = report.checks.find((check) => check.id === "text")!;
    expect(text.status).toBe("failed");
    expect(text.failed_shots).toEqual([3]);
    expect(text.note).toContain("镜头 3");
  });

  it("未配置视觉模型时不伪造通过", () => {
    const report = buildVideoQaReport({
      shots: frames,
      vision: null,
      hasReference: true,
      video_url: "/api/media/final.mp4",
    });
    expect(report.status).toBe("failed");
    expect(report.vision).toBe(false);
    expect(report.checks.every((check) => check.status === "skipped")).toBe(true);
    expect(report.note).toContain("未配置视觉模型");
  });

  it("缺少商品参考图时一致性记为未检查并阻断", () => {
    const report = buildVideoQaReport({
      shots: frames,
      vision: shotPayload(),
      hasReference: false,
      video_url: "/api/media/final.mp4",
    });
    expect(report.status).toBe("failed");
    expect(report.checks.find((check) => check.id === "consistency")!.status).toBe("skipped");
    expect(report.checks.find((check) => check.id === "text")!.status).toBe("passed");
  });
});

describe("video qa human review", () => {
  function review(verdict: "pass" | "fail", at: number): VideoQaHumanReview {
    return { verdict, reviewer_id: 8, at, note: "", failed_shots: verdict === "fail" ? [2] : [] };
  }

  it("保留首次人工判定，返工复核不改变首版结果", () => {
    const first = withHumanReview({ passed: true }, review("fail", 1));
    expect((first.first_review as VideoQaHumanReview).verdict).toBe("fail");
    const second = withHumanReview(first, review("pass", 2));
    expect((second.human as VideoQaHumanReview).verdict).toBe("pass");
    expect((second.first_review as VideoQaHumanReview).verdict).toBe("fail");
  });

  it("首版通过率按首次判定计算", () => {
    const stats = computeFirstPass([
      review("pass", 1),
      review("fail", 2),
      review("pass", 3),
      null,
    ]);
    expect(stats).toEqual({ reviewed: 3, passed: 2, rate: 66.7 });
    expect(computeFirstPass([])).toEqual({ reviewed: 0, passed: 0, rate: null });
  });
});

describe("inspect video qa", () => {
  it("抽帧后把视觉结论整理为逐镜结果", async () => {
    mockState.vision = shotPayload({
      2: { consistency: { passed: false, score: 20, issues: ["款式不同"] } },
    });
    mockState.error = "";
    const { report, missed_shots } = await inspectVideoQa({
      userId: 8,
      runId: 77,
      videoUrl: "/api/media/final.mp4",
      shots: [1, 2, 3].map((index) => ({
        index,
        video_url: `/api/media/shot-${index}.mp4`,
      })),
      referenceUrl: "https://example.com/product.jpg",
    });
    expect(missed_shots).toEqual([]);
    expect(report.status).toBe("failed");
    expect(report.video_url).toBe("/api/media/final.mp4");
    expect(mockState.contexts.at(-1)?.runId).toBe(77);
    expect(report.shots.find((shot) => shot.index === 2)?.frame_url).toContain("shot-2.jpg");
    expect(report.checks.find((check) => check.id === "consistency")!.failed_shots).toEqual([2]);
  });

  it("视觉调用失败时记录原因并保持不通过", async () => {
    mockState.vision = null;
    mockState.error = "模型超时";
    const { report } = await inspectVideoQa({
      userId: 8,
      videoUrl: "/api/media/final.mp4",
      shots: [{ index: 1, video_url: "/api/media/shot-1.mp4" }],
      referenceUrl: "https://example.com/product.jpg",
    });
    expect(report.status).toBe("failed");
    expect(report.note).toContain("视觉检查失败");
    expect(report.checks.find((check) => check.id === "consistency")!.note).toContain("模型超时");
  });
});
