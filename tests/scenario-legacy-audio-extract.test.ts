import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";

import { createReverseTask } from "@/server/creations";
import { db } from "@/server/db";
import { reverseTasks, runSteps, runs } from "@/server/db/schema";
import { ensureLegacyAudioExtractScenario } from "@/server/scenarios/legacy-audio-extract";

import { TestContext } from "./helpers";

const mocks = vi.hoisted(() => ({
  asrEnabled: true,
  transcript: "今天我们来做一期通勤穿搭。\n第二段讲版型和面料。",
  transcribeAudio: vi.fn(async () => mocks.transcript),
  transcribeAudioDetailed: vi.fn(async () => ({
    text: mocks.transcript,
    segments: [],
    timestamped: false,
  })),
}));

vi.mock("@/server/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/ai")>();
  return {
    ...actual,
    transcribeAudio: mocks.transcribeAudio,
    transcribeAudioDetailed: mocks.transcribeAudioDetailed,
    optionalScene: async (
      scene: string,
      run: (config: Record<string, unknown>, report: () => void) => Promise<unknown>,
    ) => {
      if (scene !== "asr_transcribe" || !mocks.asrEnabled) return null;
      return run(
        {
          name: "测试语音模型",
          model: "stub-asr",
          endpoint: "https://stub.local/v1",
          apiKey: "",
        },
        () => {},
      );
    },
    chatCompletion: async () => "{}",
  };
});

const ctx = new TestContext();
const adminId = "zz_test_admin";
const userIds: number[] = [];
const previousFlag = process.env.SCENARIO_LEGACY_OPERATIONS;

afterAll(async () => {
  if (userIds.length) {
    await db.delete(reverseTasks).where(inArray(reverseTasks.userId, userIds));
  }
  if (previousFlag === undefined) {
    delete process.env.SCENARIO_LEGACY_OPERATIONS;
  } else {
    process.env.SCENARIO_LEGACY_OPERATIONS = previousFlag;
  }
  await ctx.cleanup();
});

describe("audio_extract 旧 operation 场景迁移", () => {
  it("灰度开启时经内置处理器转写，返回与旧实现一致", async () => {
    const seed = await ensureLegacyAudioExtractScenario({ adminId });
    ctx.trackSkillId(seed.transcribeSkillId);
    ctx.trackScenarioId(seed.scenarioId);
    const again = await ensureLegacyAudioExtractScenario({ adminId });
    expect(again.scenarioId).toBe(seed.scenarioId);

    const user = await ctx.createUser("audio_on");
    await ctx.fundUser(user.id, 10);
    userIds.push(user.id);
    const input = {
      operation: "audio_extract",
      sourceType: "url",
      mediaType: "audio",
      platform: "抖音",
      sourceUrl: "https://example.com/audio/123.mp3",
      userContent: "保留语气词",
    };

    delete process.env.SCENARIO_LEGACY_OPERATIONS;
    const legacy = await createReverseTask(user.id, input);

    mocks.asrEnabled = true;
    process.env.SCENARIO_LEGACY_OPERATIONS = "audio_extract";
    const viaScenario = await createReverseTask(user.id, input);

    expect(viaScenario.prompt).toBe(legacy.prompt);
    expect(viaScenario.negative_prompt).toBe(legacy.negative_prompt);
    expect(viaScenario.analysis).toEqual(legacy.analysis);
    expect(viaScenario.status).toBe("success");

    const runRows = await db.select().from(runs).where(eq(runs.userId, user.id));
    for (const row of runRows) ctx.trackRunId(row.id);
    // 旧链路补建兼容 Run，场景链路另有自己的 Run。
    expect(runRows).toHaveLength(2);
    expect(runRows.some((row) => row.kind === "tool")).toBe(true);
    const run = runRows.find((row) => row.kind === "scenario")!;
    expect(run.kind).toBe("scenario");
    expect(run.status).toBe("succeeded");

    const steps = await db.select().from(runSteps).where(eq(runSteps.runId, run.id));
    const transcribe = steps.find((step) => step.stepKey === "transcribe");
    expect(transcribe?.status).toBe("succeeded");
    expect(transcribe?.outputSnapshot).toMatchObject({ transcript: mocks.transcript });
  }, 120_000);

  it("ASR 未启用时返回占位结果，与旧实现一致且 Run 成功", async () => {
    const user = await ctx.createUser("audio_noasr");
    await ctx.fundUser(user.id, 10);
    userIds.push(user.id);
    const input = {
      operation: "audio_extract",
      sourceType: "url",
      mediaType: "audio",
      sourceUrl: "https://example.com/audio/456.mp3",
      platform: "抖音",
      userContent: "保留语气词",
    };

    mocks.asrEnabled = false;
    delete process.env.SCENARIO_LEGACY_OPERATIONS;
    const legacy = await createReverseTask(user.id, input);

    process.env.SCENARIO_LEGACY_OPERATIONS = "audio_extract";
    const viaScenario = await createReverseTask(user.id, input);

    expect(viaScenario.prompt).toBe(legacy.prompt);
    expect(viaScenario.negative_prompt).toBe(legacy.negative_prompt);
    expect(viaScenario.analysis).toEqual(legacy.analysis);

    const runRows = await db.select().from(runs).where(eq(runs.userId, user.id));
    for (const row of runRows) ctx.trackRunId(row.id);
    expect(runRows).toHaveLength(2);
    expect(runRows.some((row) => row.kind === "tool")).toBe(true);
    expect(runRows.find((row) => row.kind === "scenario")?.status).toBe("succeeded");
    mocks.asrEnabled = true;
  }, 120_000);

  it("灰度关闭时走旧实现，并补建兼容 Run 供旧记录反查", async () => {
    const user = await ctx.createUser("audio_off");
    userIds.push(user.id);
    delete process.env.SCENARIO_LEGACY_OPERATIONS;

    const result = await createReverseTask(user.id, {
      operation: "audio_extract",
      sourceType: "url",
      mediaType: "audio",
      sourceUrl: "https://example.com/audio/789.mp3",
    });

    expect(result.status).toBe("success");
    const runRows = await db.select().from(runs).where(eq(runs.userId, user.id));
    expect(runRows).toHaveLength(1);
    ctx.trackRunId(runRows[0]!.id);
    expect(runRows[0]!.kind).toBe("tool");
    expect(runRows[0]!.status).toBe("succeeded");
  }, 90_000);
});
