import { execFile, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { POST as processRoute } from "@/app/api/front/media/process/route";
import type { MediaIngestResult } from "@/lib/media-ingest";
import type { MediaProcessingResult } from "@/lib/media-processing";
import { db } from "@/server/db";
import { userSessions } from "@/server/db/schema";
import { ingestUploadedMedia } from "@/server/media-ingest";
import { processVideoMedia } from "@/server/media-processing";
import { deleteStoredMedia } from "@/server/storage";

import { TestContext } from "./helpers";

const execFileAsync = promisify(execFile);
const ffmpegBin = process.env.FFMPEG_PATH?.trim() || "ffmpeg";
const ffprobeBin = process.env.FFPROBE_PATH?.trim() || "ffprobe";
const ffmpegReady =
  spawnSync(ffmpegBin, ["-version"], { stdio: "ignore" }).status === 0 &&
  spawnSync(ffprobeBin, ["-version"], { stdio: "ignore" }).status === 0;
const ffmpegIt = ffmpegReady ? it : it.skip;

const ctx = new TestContext();
let owner = 0;
let token = "";
let workDir = "";
let cuts = Buffer.alloc(0);
let silent = Buffer.alloc(0);
let cutsMedia: MediaIngestResult | null = null;
let silentMedia: MediaIngestResult | null = null;
let longMedia: MediaIngestResult | null = null;
const storedUrls = new Set<string>();

function filePart(buffer: Buffer): BlobPart {
  const bytes = new Uint8Array(buffer.byteLength);
  bytes.set(buffer);
  return bytes as BlobPart;
}

function trackMedia(media: MediaIngestResult): MediaIngestResult {
  if (media.stored) storedUrls.add(media.url);
  return media;
}

function trackProcessing(result: MediaProcessingResult): MediaProcessingResult {
  for (const frame of result.keyframes) storedUrls.add(frame.url);
  if (result.cover) storedUrls.add(result.cover.url);
  if (result.audio) storedUrls.add(result.audio.url);
  return result;
}

async function makeVideo(target: string, withAudio: boolean): Promise<void> {  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "color=c=black:s=320x240:d=2:r=10",
    "-f",
    "lavfi",
    "-i",
    "color=c=white:s=320x240:d=2:r=10",
    "-f",
    "lavfi",
    "-i",
    "color=c=red:s=320x240:d=2:r=10",
  ];
  if (withAudio) {
    args.push(
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=44100:duration=6",
      "-filter_complex",
      "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]",
      "-map",
      "[v]",
      "-map",
      "3:a",
    );
  } else {
    args.push(
      "-filter_complex",
      "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]",
      "-map",
      "[v]",
    );
  }
  args.push(
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "96k",
    "-shortest",
    target,
  );
  await execFileAsync(ffmpegBin, args, { maxBuffer: 8 * 1024 * 1024, windowsHide: true });
}

async function makeLongVideo(target: string): Promise<void> {
  await execFileAsync(
    ffmpegBin,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=black:s=320x240:d=15:r=8",
      "-f",
      "lavfi",
      "-i",
      "color=c=white:s=320x240:d=15:r=8",
      "-f",
      "lavfi",
      "-i",
      "color=c=red:s=320x240:d=15:r=8",
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:s=320x240:d=15:r=8",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=330:sample_rate=44100:duration=60",
      "-filter_complex",
      "[0:v][1:v][2:v][3:v]concat=n=4:v=1:a=0[v]",
      "-map",
      "[v]",
      "-map",
      "4:a",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "96k",
      "-shortest",
      target,
    ],
    { maxBuffer: 8 * 1024 * 1024, windowsHide: true },
  );
}

beforeAll(async () => {
  process.env.PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL || "http://127.0.0.1:3000";
  const user = await ctx.createUser("media_process");
  owner = user.id;
  token = `zz_media_process_${ctx.suffix}`.slice(0, 64);
  await db.insert(userSessions).values({
    token,
    userId: owner,
    expiresAt: new Date(Date.now() + 3_600_000),
  });

  if (!ffmpegReady) return;
  workDir = await mkdtemp(path.join(os.tmpdir(), "manju-media-process-test-"));
  const cutsPath = path.join(workDir, "cuts.mp4");
  const silentPath = path.join(workDir, "silent.mp4");
  const longPath = path.join(workDir, "long.mp4");
  await makeVideo(cutsPath, true);
  await makeVideo(silentPath, false);
  await makeLongVideo(longPath);
  cuts = await readFile(cutsPath);
  silent = await readFile(silentPath);
  const long = await readFile(longPath);

  cutsMedia = trackMedia(
    await ingestUploadedMedia(new File([filePart(cuts)], "cuts.mp4", { type: "video/mp4" }), {
      userId: owner,
    }),
  );
  silentMedia = trackMedia(
    await ingestUploadedMedia(new File([filePart(silent)], "silent.mp4", { type: "video/mp4" }), {
      userId: owner,
    }),
  );
  longMedia = trackMedia(
    await ingestUploadedMedia(new File([filePart(long)], "long.mp4", { type: "video/mp4" }), {
      userId: owner,
    }),
  );
}, 120_000);

afterAll(async () => {
  for (const url of storedUrls) await deleteStoredMedia(url).catch(() => undefined);
  await ctx.cleanup();
  if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
}, 60_000);

describe("ffmpeg 视频处理", () => {
  ffmpegIt("产出音轨、分镜、关键帧、封面，并识别硬切位置", async () => {
    if (!cutsMedia) throw new Error("测试视频未生成");
    const result = trackProcessing(await processVideoMedia(cutsMedia.url, { userId: owner }));

    expect(result.duration_sec).toBeGreaterThan(5.5);
    expect(result.duration_sec).toBeLessThan(6.5);
    expect(result.width).toBe(320);
    expect(result.height).toBe(240);
    expect(result.fps).toBe(10);
    expect(result.has_audio).toBe(true);

    expect(result.shots.length).toBeGreaterThanOrEqual(3);
    expect(result.shots[0].start_sec).toBe(0);
    expect(result.shots[result.shots.length - 1].end_sec).toBeCloseTo(result.duration_sec, 1);
    for (let index = 1; index < result.shots.length; index += 1) {
      expect(result.shots[index].start_sec).toBeCloseTo(result.shots[index - 1].end_sec, 3);
    }

    const boundaries = result.shots.slice(1).map((shot) => shot.start_sec);
    const hasBoundaryNear = (target: number) =>
      boundaries.some((time) => Math.abs(time - target) <= 0.5);
    expect(hasBoundaryNear(2)).toBe(true);
    expect(hasBoundaryNear(4)).toBe(true);

    expect(result.keyframes.length).toBeGreaterThanOrEqual(3);
    for (const frame of result.keyframes) {
      expect(frame.url).toMatch(/^\/api\/media\/media-processing\//);
      expect(frame.time_sec).toBeGreaterThanOrEqual(0);
      expect(frame.time_sec).toBeLessThanOrEqual(result.duration_sec);
      expect(frame.shot_index).toBeGreaterThanOrEqual(1);
      expect(frame.shot_index).toBeLessThanOrEqual(result.shots.length);
    }

    expect(result.audio).not.toBeNull();
    expect(result.audio?.url).toMatch(/^\/api\/media\/media-processing\//);
    expect(result.audio?.mime).toBe("audio/mp4");
    expect(result.audio?.size).toBeGreaterThan(0);

    expect(result.cover).not.toBeNull();
    expect(result.cover?.url).toMatch(/^\/api\/media\/media-processing\//);
    expect(result.cover?.time_sec).toBeGreaterThanOrEqual(0.2);
    expect(result.cover?.time_sec).toBeLessThanOrEqual(1);
  }, 60_000);

  ffmpegIt("同一视频重复处理得到一致的分镜与关键帧时间", async () => {
    if (!cutsMedia) throw new Error("测试视频未生成");
    const first = trackProcessing(await processVideoMedia(cutsMedia.url, { userId: owner }));
    const second = trackProcessing(await processVideoMedia(cutsMedia.url, { userId: owner }));

    expect(second.shots).toEqual(first.shots);
    expect(second.keyframes.map((frame) => frame.time_sec)).toEqual(
      first.keyframes.map((frame) => frame.time_sec),
    );
    expect(second.scene_threshold).toBe(first.scene_threshold);
  }, 60_000);

  ffmpegIt("60 秒视频可稳定产出音轨、关键帧序列与镜头边界", async () => {
    if (!longMedia) throw new Error("测试视频未生成");
    const result = trackProcessing(await processVideoMedia(longMedia.url, { userId: owner }));

    expect(result.duration_sec).toBeGreaterThan(59.5);
    expect(result.duration_sec).toBeLessThan(60.5);
    expect(result.has_audio).toBe(true);
    expect(result.audio).not.toBeNull();
    expect(result.shots.length).toBeGreaterThanOrEqual(4);
    const boundaries = result.shots.slice(1).map((shot) => shot.start_sec);
    for (const target of [15, 30, 45]) {
      expect(boundaries.some((time) => Math.abs(time - target) <= 0.6)).toBe(true);
    }
    expect(result.keyframes.length).toBeGreaterThanOrEqual(4);
    expect(result.cover).not.toBeNull();
  }, 60_000);

  ffmpegIt("静音视频跳过音轨但仍产出分镜与关键帧", async () => {
    if (!silentMedia) throw new Error("测试视频未生成");
    const result = trackProcessing(await processVideoMedia(silentMedia.url, { userId: owner }));

    expect(result.has_audio).toBe(false);
    expect(result.audio).toBeNull();
    expect(result.shots.length).toBeGreaterThanOrEqual(3);
    expect(result.keyframes.length).toBeGreaterThanOrEqual(3);
    expect(result.cover).not.toBeNull();
  }, 60_000);

  ffmpegIt("非视频媒体明确拒绝", async () => {
    const wav = Buffer.alloc(44 + 8_000 * 2);
    wav.write("RIFF", 0);
    wav.writeUInt32LE(36 + 8_000 * 2, 4);
    wav.write("WAVE", 8);
    wav.write("fmt ", 12);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8_000, 24);
    wav.writeUInt32LE(16_000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(8_000 * 2, 40);
    const audio = trackMedia(
      await ingestUploadedMedia(new File([filePart(wav)], "tone.wav", { type: "audio/wav" }), {
        userId: owner,
      }),
    );
    await expect(processVideoMedia(audio.url, { userId: owner })).rejects.toMatchObject({
      status: 400,
    });
  }, 60_000);

  it("站内不存在的媒体返回 404", async () => {
    await expect(
      processVideoMedia("/api/media/media-processing/not-found.mp4"),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("视频处理接口", () => {
  it("未登录拒绝", async () => {
    const response = await processRoute(
      new Request("http://local/api/front/media/process", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: "/api/media/media-processing/not-found.mp4" }),
      }),
    );
    expect(response.status).toBe(401);
  });

  ffmpegIt("登录后可处理站内视频并返回统一结构", async () => {
    if (!silentMedia) throw new Error("测试视频未生成");
    const response = await processRoute(
      new Request("http://local/api/front/media/process", {
        method: "POST",
        headers: { "content-type": "application/json", "x-user-token": token },
        body: JSON.stringify({ url: silentMedia.url }),
      }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.media).toBeNull();
    const processing = trackProcessing(body.data.processing as MediaProcessingResult);
    expect(processing.has_audio).toBe(false);
    expect(processing.keyframes.length).toBeGreaterThan(0);
  }, 60_000);
});
