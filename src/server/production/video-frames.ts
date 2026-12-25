import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { loadMediaBuffer } from "@/server/production/media";
import {
  resolveLocalMedia,
  storageKeyFromUrl,
  uploadToStorage,
} from "@/server/storage";

const FRAME_TIMEOUT_MS = 30_000;
const FRAME_MAX_SHOTS = 12;
const FRAME_SECONDS = 1.2;

export type SampledShotFrame = { index: number; url: string };

export type SampledShotFrames = {
  frames: SampledShotFrame[];
  missed: number[];
};

function ffmpegPath(): string {
  return process.env.FFMPEG_PATH?.trim() || "ffmpeg";
}

function runFfmpeg(args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      ffmpegPath(),
      args,
      { timeout: FRAME_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, windowsHide: true, cwd },
      (error) => (error ? reject(error) : resolve()),
    );
  });
}

async function materialize(
  url: string,
  workDir: string,
  name: string,
): Promise<string> {
  const key = storageKeyFromUrl(url.trim());
  if (key) {
    const local = await resolveLocalMedia(key.split("/"));
    if (local) return local.filePath;
  }
  const buffer = await loadMediaBuffer(url);
  const filePath = path.join(workDir, name);
  await writeFile(filePath, buffer);
  return filePath;
}

/**
 * 从每个镜头视频中段抽一帧，上传为可预览的站内图片。
 * 抽帧失败只记录 missed，不阻断人工复核。
 */
export async function sampleShotFrames(input: {
  userId: number;
  shots: { index: number; video_url: string }[];
}): Promise<SampledShotFrames> {
  const shots = input.shots
    .filter((shot) => shot.video_url)
    .slice(0, FRAME_MAX_SHOTS);
  if (!shots.length) return { frames: [], missed: [] };

  const workDir = await mkdtemp(path.join(os.tmpdir(), "video-qa-"));
  const frames: SampledShotFrame[] = [];
  const missed: number[] = [];
  try {
    for (const shot of shots) {
      const sourceName = `shot-${shot.index}.src`;
      const frameName = `shot-${shot.index}.jpg`;
      try {
        const source = await materialize(shot.video_url, workDir, sourceName);
        await runFfmpeg(
          [
            "-hide_banner",
            "-nostdin",
            "-loglevel",
            "error",
            "-y",
            "-ss",
            String(FRAME_SECONDS),
            "-i",
            source,
            "-frames:v",
            "1",
            "-an",
            "-sn",
            "-vf",
            "scale=720:-2",
            "-q:v",
            "4",
            frameName,
          ],
          workDir,
        );
        const buffer = await readFile(path.join(workDir, frameName));
        if (!buffer.byteLength) throw new Error("empty frame");
        const stored = await uploadToStorage(
          new File([new Uint8Array(buffer)], frameName, { type: "image/jpeg" }),
          { folder: "video-qa", userId: input.userId, kind: "original", maxBytes: 8 * 1024 * 1024 },
        );
        frames.push({ index: shot.index, url: stored.url });
      } catch {
        missed.push(shot.index);
      }
    }
    return { frames, missed };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
