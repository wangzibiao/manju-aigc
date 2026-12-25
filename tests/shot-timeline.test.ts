import { describe, expect, it } from "vitest";

import {
  SHOT_TIMELINE_TOLERANCE_SEC,
  buildShotTimeline,
  compareShotBoundaries,
  mediaFragmentUrl,
} from "@/lib/shot-timeline";

describe("原片片段引用", () => {
  it("按毫秒精度生成浏览器可定位的片段地址", () => {
    expect(mediaFragmentUrl("https://example.test/a.mp4", 1.2345, 5.6784)).toBe(
      "https://example.test/a.mp4#t=1.235,5.678",
    );
    expect(mediaFragmentUrl("https://example.test/a.mp4#old", 0, 2.5)).toBe(
      "https://example.test/a.mp4#t=0,2.5",
    );
  });

  it("分镜边界保留毫秒且不改变原片时间顺序", () => {
    const timeline = buildShotTimeline(
      [
        { index: 1, start: 0, end: 1.23456 },
        { index: 2, start: 1.23456, end: 3.5004 },
      ],
      { sourceUrl: "https://example.test/a.mp4", duration: 6 },
    );

    expect(timeline.within_tolerance).toBe(true);
    expect(timeline.tolerance_sec).toBe(SHOT_TIMELINE_TOLERANCE_SEC);
    expect(timeline.max_rounding_error_sec).toBeLessThanOrEqual(0.001);
    expect(timeline.issues).toEqual([]);
    expect(timeline.shots).toEqual([
      expect.objectContaining({
        index: 1,
        start: 0,
        end: 1.235,
        duration_sec: 1.235,
        fragment_url: "https://example.test/a.mp4#t=0,1.235",
      }),
      expect.objectContaining({
        index: 2,
        start: 1.235,
        end: 3.5,
        duration_sec: 2.265,
        fragment_url: "https://example.test/a.mp4#t=1.235,3.5",
      }),
    ]);
  });

  it("超出原片时长或时间倒挂时拒绝通过", () => {
    const timeline = buildShotTimeline(
      [
        { index: 1, start: 5, end: 7 },
        { index: 2, start: 2, end: 2 },
      ],
      { sourceUrl: "https://example.test/a.mp4", duration: 6 },
    );

    expect(timeline.within_tolerance).toBe(false);
    expect(timeline.issues.map((item) => item.code)).toEqual(
      expect.arrayContaining([
        "shots.out_of_source",
        "shots.range",
        "shots.order",
        "shots.index_duplicate",
      ].filter((code) => code !== "shots.index_duplicate")),
    );
  });
});

describe("≤0.5s 边界误差验收", () => {
  it("恰好 0.5s 通过，超过 0.5s 失败", () => {
    const reference = [
      { index: 1, start: 0, end: 2 },
      { index: 2, start: 2, end: 4 },
    ];
    const exact = compareShotBoundaries(reference, [
      { index: 1, start: 0.5, end: 2.5 },
      { index: 2, start: 1.5, end: 4.5 },
    ]);
    expect(exact.within_tolerance).toBe(true);
    expect(exact.max_abs_error_sec).toBe(0.5);

    const failed = compareShotBoundaries(reference, [
      { index: 1, start: 0.501, end: 2 },
      { index: 2, start: 2, end: 4 },
    ]);
    expect(failed.within_tolerance).toBe(false);
    expect(failed.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "candidate.boundary" })]),
    );
  });

  it("缺失分镜不能通过，多余分镜只告警", () => {
    const reference = [
      { index: 1, start: 0, end: 2 },
      { index: 2, start: 2, end: 4 },
    ];
    const missing = compareShotBoundaries(reference, [{ index: 1, start: 0, end: 2 }]);
    expect(missing.within_tolerance).toBe(false);
    expect(missing.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "candidate.missing" })]),
    );

    const extra = compareShotBoundaries(reference, [
      ...reference,
      { index: 3, start: 4, end: 6 },
    ]);
    expect(extra.within_tolerance).toBe(true);
    expect(extra.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "candidate.extra", severity: "warning" }),
      ]),
    );
  });

  it("JSON 落库往返后误差仍不超过 0.5ms", () => {
    const original = [
      { index: 1, start: 0.1234, end: 0.9876 },
      { index: 2, start: 1.1111, end: 2.2222 },
    ];
    const restored = JSON.parse(JSON.stringify(original)) as typeof original;
    const comparison = compareShotBoundaries(original, restored);
    expect(comparison.within_tolerance).toBe(true);
    expect(comparison.max_abs_error_sec).toBe(0);
  });
});
