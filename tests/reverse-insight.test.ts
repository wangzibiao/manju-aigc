import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  GET as getReverseInsightRoute,
  POST as postReverseInsightRoute,
} from "@/app/api/front/reverse/records/[id]/insight/route";
import type { ViralInsightV1 } from "@/lib/viral-insight";
import { db } from "@/server/db";
import { insights, reverseTasks } from "@/server/db/schema";
import { createInsight } from "@/server/insights";
import { issueUserSession } from "@/server/user-store";
import { TestContext } from "./helpers";

const ctx = new TestContext();
const taskIds: number[] = [];
const sourceUrl = "https://example.test/reverse-source.mp4";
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
      url: sourceUrl,
      rights: "reference_only",
    },
    transcript: [
      { start: 0.2, end: 1.6, text: "先看承重测试" },
      { start: 2.1, end: 3.8, text: "一百二十斤站上去" },
    ],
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
    structure: ["痛点钩子", "产品露出"],
    style: { palette: "暖色", pace: "快切", music: "鼓点" },
    product_transfer: { keep: ["结构"], replace: ["品类"] },
    risks: ["极限词"],
  };
}

function evidence() {
  return {
    source_url: sourceUrl,
    understood_at: "2026-12-12T00:00:00.000Z",
    transcript_status: "ok",
    transcript_timestamped: true,
    coverage: { shots: 2, processed: 2, ok: 1, degraded: 1, failed: 0 },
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
        sources: { asr: "ok", vision: "failed", ocr: "missing" },
        status: "degraded",
        errors: ["视觉理解失败，已保留转写"],
        ocr_blocks: [],
      },
    ],
    notes: ["第 2 镜视觉理解降级"],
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

beforeAll(async () => {
  const owner = await ctx.createUser("reverse_insight_owner");
  const stranger = await ctx.createUser("reverse_insight_stranger");
  ownerId = owner.id;
  strangerId = stranger.id;
  ownerToken = await issueUserSession(ownerId);
  strangerToken = await issueUserSession(strangerId);
});

afterAll(async () => {
  if (taskIds.length) {
    await db.delete(reverseTasks).where(inArray(reverseTasks.id, taskIds));
    await db.delete(reverseTasks).where(eq(reverseTasks.userId, ownerId));
    await db.delete(reverseTasks).where(eq(reverseTasks.userId, strangerId));
  }
  await ctx.cleanup();
});

describe("解析记录分镜理解", () => {
  it("按原片地址关联解析记录，返回分镜口播、降级状态与片段引用", async () => {
    const task = await createReverseTask(ownerId, sourceUrl);
    const created = await createInsight(ownerId, { payload: payload(), evidence: evidence() });

    const response = await getReverseInsightRoute(
      new Request(`http://localhost/api/front/reverse/records/${task.id}/insight`, {
        headers: { "x-user-token": ownerToken },
      }),
      { params: Promise.resolve({ id: String(task.id) }) },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: {
        task_id: number;
        insight: { id: number; status: string; payload: { structure: string[]; risks: string[] } };
        shots: {
          within_tolerance: boolean;
          shots: {
            index: number;
            narration: string;
            status: string;
            keyframe_url: string;
            errors: string[];
            clip: { fragment_url: string };
          }[];
        };
      };
    };
    expect(body.data.task_id).toBe(task.id);
    expect(body.data.insight.id).toBe(created.insight.id);
    expect(body.data.insight.payload.structure).toEqual(["痛点钩子", "产品露出"]);
    expect(body.data.insight.payload.risks).toEqual(["极限词"]);
    expect(body.data.shots.within_tolerance).toBe(true);
    expect(body.data.shots.shots[0]).toMatchObject({
      index: 1,
      narration: "先看承重测试",
      status: "ok",
      keyframe_url: "https://example.test/frame-1.jpg",
      clip: { fragment_url: "https://example.test/reverse-source.mp4#t=0,2" },
    });
    expect(body.data.shots.shots[1]).toMatchObject({
      index: 2,
      narration: "一百二十斤站上去",
      status: "degraded",
      errors: ["视觉理解失败，已保留转写"],
      clip: { fragment_url: "https://example.test/reverse-source.mp4#t=2,4.125" },
    });
  });

  it("已有关联理解时 POST 直接复用，不重复生成", async () => {
    const task = await createReverseTask(ownerId, sourceUrl);
    const created = await createInsight(ownerId, { payload: payload(), evidence: evidence() });
    const countRows = async () =>
      (
        await db
          .select({ id: insights.id })
          .from(insights)
          .where(and(eq(insights.userId, ownerId), eq(insights.sourceUrl, sourceUrl)))
      ).length;
    const before = await countRows();

    const response = await postReverseInsightRoute(
      new Request(`http://localhost/api/front/reverse/records/${task.id}/insight`, {
        method: "POST",
        headers: { "x-user-token": ownerToken },
      }),
      { params: Promise.resolve({ id: String(task.id) }) },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { insight: { id: number } } };
    expect(body.data.insight.id).toBe(created.insight.id);
    expect(await countRows()).toBe(before);
  });

  it("未生成的视频记录返回 404，并做用户隔离", async () => {
    const task = await createReverseTask(ownerId, "https://example.test/without-insight.mp4");

    const response = await getReverseInsightRoute(
      new Request(`http://localhost/api/front/reverse/records/${task.id}/insight`, {
        headers: { "x-user-token": ownerToken },
      }),
      { params: Promise.resolve({ id: String(task.id) }) },
    );
    expect(response.status).toBe(404);

    const anonymous = await getReverseInsightRoute(
      new Request(`http://localhost/api/front/reverse/records/${task.id}/insight`),
      { params: Promise.resolve({ id: String(task.id) }) },
    );
    expect(anonymous.status).toBe(401);

    const stranger = await getReverseInsightRoute(
      new Request(`http://localhost/api/front/reverse/records/${task.id}/insight`, {
        headers: { "x-user-token": strangerToken },
      }),
      { params: Promise.resolve({ id: String(task.id) }) },
    );
    expect(stranger.status).toBe(404);

    const invalid = await postReverseInsightRoute(
      new Request("http://localhost/api/front/reverse/records/99999999/insight", {
        method: "POST",
        headers: { "x-user-token": ownerToken },
      }),
      { params: Promise.resolve({ id: "99999999" }) },
    );
    expect(invalid.status).toBe(404);
  });
});
