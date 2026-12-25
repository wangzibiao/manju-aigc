import { execFile, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { AudioCue } from "@/lib/viral-clone-audio";
import { renderAssembly } from "@/server/assembly-media";
import { uploadRoot } from "@/server/storage";

const execFileAsync = promisify(execFile);
const ffmpegBin = process.env.FFMPEG_PATH?.trim() || "ffmpeg";
const ffprobeBin = process.env.FFPROBE_PATH?.trim() || "ffprobe";
const ffmpegReady =
  spawnSync(ffmpegBin, ["-version"], { stdio: "ignore" }).status === 0 &&
  spawnSync(ffprobeBin, ["-version"], { stdio: "ignore" }).status === 0;
const ffmpegIt = ffmpegReady ? it : it.skip;

const fixtureRoot = `assembly-media-test-${process.pid}`;
const sourceDir = `${fixtureRoot}/${Date.now()}`;
const sourceRoot = path.join(uploadRoot(), fixtureRoot, path.basename(sourceDir));
const createdFiles: string[] = [];

function mediaUrl(name: string): string {
  return `/api/media/${sourceDir}/${name}`;
}

async function run(args: string[]): Promise<void> {
  await execFileAsync(ffmpegBin, args, { timeout: 120_000, windowsHide: true });
}

beforeAll(async () => {
  await mkdir(sourceRoot, { recursive: true });
  for (const index of [1, 2, 3]) {
    const video = path.join(sourceRoot, `video-${index}.mp4`);
    createdFiles.push(video);
    await run([
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      `color=c=0x${["225588", "2f7a4d", "7a4a2f"][index - 1]}:s=320x240:d=2:r=25`,
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      video,
    ]);
    const audio = path.join(sourceRoot, `voice-${index}.m4a`);
    createdFiles.push(audio);
    await run([
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=${300 + index * 80}:duration=2`,
      "-c:a",
      "aac",
      audio,
    ]);
  }
  const bgm = path.join(sourceRoot, "bgm.m4a");
  createdFiles.push(bgm);
  await run([
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=220:duration=3",
    "-c:a",
    "aac",
    bgm,
  ]);
}, 120_000);

afterAll(async () => {
  await rm(path.join(uploadRoot(), fixtureRoot), { recursive: true, force: true }).catch(
    () => undefined,
  );
});

function cuesForShots(): AudioCue[] {
  const texts = [
    ["承重测试开始。", "一百二十斤站上去。"],
    ["椅面不晃。", "收纳只要一秒。"],
    ["放回沙发缝。", "上车带走。"],
  ];
  return texts.flatMap((items, shotIndex) =>
    items.map((text, index) => ({
      shot_index: shotIndex + 1,
      index: index + 1,
      start: shotIndex * 5 + index * 2,
      end: shotIndex * 5 + index * 2 + 2,
      text,
    })),
  );
}

describe("M3-BE-04 成片渲染", () => {
  ffmpegIt("合成 720×1280 竖屏、烧录字幕并混入 BGM", async () => {
    const rendered = await renderAssembly({
      shots: [1, 2, 3].map((index) => ({
        index,
        video_url: mediaUrl(`video-${index}.mp4`),
        audio_url: mediaUrl(`voice-${index}.m4a`),
      })),
      cues: cuesForShots(),
      bgm: { url: mediaUrl("bgm.m4a"), volume: 40 },
    });

    expect(rendered.video.byteLength).toBeGreaterThan(1000);
    expect(rendered.cover?.byteLength ?? 0).toBeGreaterThan(100);
    expect(rendered.duration_sec).toBeGreaterThan(14.7);
    expect(rendered.duration_sec).toBeLessThan(15.3);
    expect(rendered.width).toBe(720);
    expect(rendered.height).toBe(1280);
    expect(rendered.fps).toBe(30);

    const workDir = await mkdtemp(path.join(os.tmpdir(), "assembly-probe-"));
    const finalPath = path.join(workDir, "final.mp4");
    try {
      const { writeFile } = await import("node:fs/promises");
      await writeFile(finalPath, rendered.video);
      const { stdout } = await execFileAsync(
        ffprobeBin,
        ["-v", "error", "-print_format", "json", "-show_streams", finalPath],
        { timeout: 30_000, windowsHide: true, encoding: "utf8" },
      );
      const parsed = JSON.parse(stdout) as {
        streams?: { codec_type?: string; codec_name?: string }[];
      };
      const video = parsed.streams?.find((stream) => stream.codec_type === "video");
      const audio = parsed.streams?.find((stream) => stream.codec_type === "audio");
      expect(video?.codec_name).toBe("h264");
      expect(audio?.codec_name).toBe("aac");
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }, 240_000);
});
