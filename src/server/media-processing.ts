import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  MEDIA_PROCESSING_DEFAULT_SCENE_THRESHOLD,
  MEDIA_PROCESSING_MAX_DURATION_SEC,
  MEDIA_PROCESSING_MAX_KEYFRAMES,
  MEDIA_PROCESSING_MAX_SHOTS,
  type MediaAudioTrack,
  type MediaProcessingResult,
  type MediaShot,
} from "@/lib/media-processing";
import {
  deleteStoredMedia,
  resolveLocalMedia,
  storageKeyFromUrl,
  storageRedirectUrl,
  uploadToStorage,
} from "@/server/storage";

const MAX_SOURCE_BYTES = 200 * 1024 * 1024;
const PROBE_TIMEOUT_MS = 20_000;
const SCENE_TIMEOUT_MS = 180_000;
const FRAME_TIMEOUT_MS = 45_000;
const AUDIO_TIMEOUT_MS = 120_000;
const TOOL_MAX_BUFFER = 8 * 1024 * 1024;

type ProcessOptions = {
  userId?: number | null;
  sceneThreshold?: number;
};

type VideoProbe = {
  duration_sec: number;
  width?: number;
  height?: number;
  fps?: number;
  has_audio: boolean;
  video_codec?: string;
  audio_codec?: string;
  container?: string;
};

type ProbeStream = {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  duration?: string;
  avg_frame_rate?: string;
  disposition?: { attached_pic?: number };
};

type ProbeResult = {
  format?: { duration?: string; format_name?: string };
  streams?: ProbeStream[];
};

function processingError(message: string, status = 400): Error {
  return Object.assign(new Error(message), { status });
}

function ffmpegPath(): string {
  return process.env.FFMPEG_PATH?.trim() || "ffmpeg";
}

function ffprobePath(): string {
  return process.env.FFPROBE_PATH?.trim() || "ffprobe";
}

function lastLine(value: string | undefined): string {
  const lines = (value ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length ? lines[lines.length - 1] : "";
}

function toolError(label: string, cause: unknown): Error {
  const error = cause as { code?: string; killed?: boolean; signal?: string; stderr?: string; message?: string };
  if (error?.code === "ENOENT") {
    return processingError(
      `未找到 ${label} 可执行文件，请安装 ffmpeg 或配置 FFMPEG_PATH/FFPROBE_PATH`,
      503,
    );
  }
  if (error?.killed || error?.signal === "SIGTERM") {
    return processingError(`${label}处理超时，请稍后重试`, 504);
  }
  const detail = lastLine(error?.stderr) || error?.message || "未知错误";
  return processingError(`${label}失败：${detail}`, 500);
}

function runTool(
  tool: string,
  args: string[],
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      tool,
      args,
      { timeout: timeoutMs, maxBuffer: TOOL_MAX_BUFFER, windowsHide: true, encoding: "utf8" },
      (error, stdout, stderr) => {
        if (error) {
          reject(Object.assign(error, { stderr: String(stderr || stdout || "") }));
          return;
        }
        resolve({ stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      },
    );
  });
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function parseRate(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const [rawNum, rawDen] = value.split("/");
  const num = Number(rawNum);
  const den = Number(rawDen);
  if (Number.isFinite(num) && Number.isFinite(den) && den > 0) return num / den;
  return Number.isFinite(num) && num > 0 ? num : undefined;
}

async function probeVideoFile(filePath: string): Promise<VideoProbe> {
  let stdout = "";
  try {
    ({ stdout } = await runTool(
      ffprobePath(),
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", filePath],
      PROBE_TIMEOUT_MS,
    ));
  } catch (cause) {
    throw toolError("ffprobe", cause);
  }

  let parsed: ProbeResult;
  try {
    parsed = JSON.parse(stdout) as ProbeResult;
  } catch {
    throw processingError("视频探测结果解析失败", 422);
  }

  const streams = parsed.streams ?? [];
  const video = streams.find(
    (stream) => stream.codec_type === "video" && stream.disposition?.attached_pic !== 1,
  );
  if (!video) throw processingError("仅支持视频文件（未检测到视频轨）", 400);
  const audio = streams.find((stream) => stream.codec_type === "audio");

  const candidates = [parsed.format?.duration, video.duration, audio?.duration]
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value > 0);
  if (!candidates.length) throw processingError("无法读取视频时长，文件可能已损坏", 422);
  const duration = Math.max(...candidates);
  if (duration > MEDIA_PROCESSING_MAX_DURATION_SEC) {
    throw processingError(
      `视频超过 ${MEDIA_PROCESSING_MAX_DURATION_SEC / 60} 分钟，暂不支持处理`,
      400,
    );
  }

  return {
    duration_sec: duration,
    width: video.width,
    height: video.height,
    fps: parseRate(video.avg_frame_rate),
    has_audio: Boolean(audio),
    video_codec: video.codec_name,
    audio_codec: audio?.codec_name,
    container: parsed.format?.format_name,
  };
}

async function materializeSource(
  sourceUrl: string,
  workDir: string,
): Promise<{ filePath: string; key: string }> {
  const key = storageKeyFromUrl(sourceUrl);
  if (!key) {
    throw processingError("仅支持站内媒体地址；外链请先通过媒体 Ingest 转存", 400);
  }

  const local = await resolveLocalMedia(key.split("/"));
  if (local) return { filePath: local.filePath, key };

  const signed = await storageRedirectUrl(key);
  if (!signed) throw processingError("媒体不存在或已过期", 404);

  let response: Response;
  try {
    response = await fetch(signed, { signal: AbortSignal.timeout(60_000) });
  } catch (cause) {
    throw processingError(
      `媒体下载失败：${cause instanceof Error ? cause.message : "网络不可达"}`,
      502,
    );
  }
  if (!response.ok) {
    throw processingError(`媒体下载失败：HTTP ${response.status}`, 502);
  }
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_SOURCE_BYTES) {
    throw processingError("视频超过 200MB，无法处理", 413);
  }
  const buffer = new Uint8Array(await response.arrayBuffer());
  if (buffer.byteLength > MAX_SOURCE_BYTES) {
    throw processingError("视频超过 200MB，无法处理", 413);
  }
  const extension = path.extname(key) || ".bin";
  const filePath = path.join(workDir, `source${extension}`);
  await writeFile(filePath, buffer);
  return { filePath, key };
}

async function detectSceneBoundaries(
  filePath: string,
  threshold: number,
  duration: number,
): Promise<number[]> {
  const filter = `select='gt(scene,${threshold.toFixed(2)})',showinfo`;
  let stderr = "";
  try {
    ({ stderr } = await runTool(
      ffmpegPath(),
      [
        "-hide_banner",
        "-nostdin",
        "-nostats",
        "-loglevel",
        "info",
        "-i",
        filePath,
        "-filter:v",
        filter,
        "-an",
        "-sn",
        "-f",
        "null",
        "-",
      ],
      SCENE_TIMEOUT_MS,
    ));
  } catch (cause) {
    throw toolError("ffmpeg 场景检测", cause);
  }

  const detected: number[] = [];
  const matches = stderr.matchAll(/pts_time:\s*([0-9]+(?:\.[0-9]+)?)/g);
  for (const match of matches) {
    const time = Number(match[1]);
    if (Number.isFinite(time)) detected.push(time);
  }

  detected.sort((a, b) => a - b);
  const endGuard = Math.max(0.5, duration - 0.2);
  const boundaries: number[] = [];
  for (const time of detected) {
    if (time < 0.35 || time > endGuard) continue;
    const previous = boundaries[boundaries.length - 1];
    if (previous !== undefined && time - previous < 0.35) continue;
    boundaries.push(time);
    if (boundaries.length >= MEDIA_PROCESSING_MAX_SHOTS - 1) break;
  }
  return boundaries;
}

function buildShots(boundaries: number[], duration: number): MediaShot[] {
  const starts = [0, ...boundaries];
  return starts.map((start, index) => ({
    index: index + 1,
    start_sec: round3(start),
    end_sec: round3(index + 1 < starts.length ? starts[index + 1] : duration),
  }));
}

function dedupeTimes(times: number[], minGap: number): number[] {
  const sorted = [...times].sort((a, b) => a - b);
  const unique: number[] = [];
  for (const time of sorted) {
    if (!Number.isFinite(time) || time < 0) continue;
    const previous = unique[unique.length - 1];
    if (previous !== undefined && time - previous < minGap) continue;
    unique.push(time);
  }
  return unique;
}

function pickKeyframeTimes(shots: MediaShot[], duration: number): number[] {
  const times: number[] = [];
  const add = (time: number) => {
    if (Number.isFinite(time) && time >= 0 && time <= duration - 0.15) times.push(time);
  };

  for (const shot of shots) {
    const length = shot.end_sec - shot.start_sec;
    add(shot.start_sec + Math.min(0.25, length / 2));
    if (length > 8) add(shot.start_sec + length / 2);
  }

  if (shots.length < 3 || times.length < 3) {
    const step = Math.max(2, duration / 8);
    for (let time = step; time < duration - 0.2; time += step) add(time);
  }

  let unique = dedupeTimes(times, 0.4);
  if (unique.length > MEDIA_PROCESSING_MAX_KEYFRAMES) {
    const sampled: number[] = [];
    for (let index = 0; index < MEDIA_PROCESSING_MAX_KEYFRAMES; index += 1) {
      const sourceIndex = Math.round(
        (index * (unique.length - 1)) / (MEDIA_PROCESSING_MAX_KEYFRAMES - 1),
      );
      sampled.push(unique[sourceIndex]);
    }
    unique = dedupeTimes(sampled, 0.4);
  }
  return unique;
}

function shotIndexAt(shots: MediaShot[], time: number): number {
  let index = shots[0]?.index ?? 1;
  for (const shot of shots) {
    if (time >= shot.start_sec) index = shot.index;
    else break;
  }
  return index;
}

async function extractFrame(
  sourcePath: string,
  time: number,
  targetPath: string,
  maxWidth: number,
): Promise<boolean> {
  const args = (withScale: boolean) => [
    "-hide_banner",
    "-nostdin",
    "-loglevel",
    "error",
    "-ss",
    time.toFixed(3),
    "-i",
    sourcePath,
    "-frames:v",
    "1",
    "-an",
    "-sn",
    ...(withScale ? ["-vf", `scale='min(${maxWidth},iw)':-2`] : []),
    "-q:v",
    "3",
    "-y",
    targetPath,
  ];

  for (const withScale of [true, false]) {
    try {
      await runTool(ffmpegPath(), args(withScale), FRAME_TIMEOUT_MS);
      const info = await stat(targetPath);
      if (info.isFile() && info.size > 0) return true;
    } catch {
      // 缩略滤镜不可用时回退原尺寸再试一次
    }
  }
  return false;
}

async function extractAudio(sourcePath: string, targetPath: string): Promise<boolean> {
  try {
    await runTool(
      ffmpegPath(),
      [
        "-hide_banner",
        "-nostdin",
        "-loglevel",
        "error",
        "-i",
        sourcePath,
        "-vn",
        "-sn",
        "-map",
        "0:a:0",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-movflags",
        "+faststart",
        "-y",
        targetPath,
      ],
      AUDIO_TIMEOUT_MS,
    );
    const info = await stat(targetPath);
    return info.isFile() && info.size > 0;
  } catch {
    return false;
  }
}

async function storeDerivative(
  filePath: string,
  fileName: string,
  mime: string,
  userId: number | null,
): Promise<{ url: string; key: string; size: number }> {
  const buffer = await readFile(filePath);
  const bytes = new Uint8Array(buffer.byteLength);
  bytes.set(buffer);
  return uploadToStorage(new File([bytes], fileName, { type: mime }), {
    folder: "media-processing",
    userId,
    kind: "original",
  });
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  task: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await task(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

/** 对站内视频做场景切分、抽帧、抽音轨与封面；输出转存到对象存储。 */
export async function processVideoMedia(
  sourceUrl: string,
  options: ProcessOptions = {},
): Promise<MediaProcessingResult> {
  const userId = options.userId ?? null;
  const threshold = Number.isFinite(options.sceneThreshold)
    ? Math.min(0.9, Math.max(0.08, Number(options.sceneThreshold)))
    : MEDIA_PROCESSING_DEFAULT_SCENE_THRESHOLD;
  const workDir = await mkdtemp(path.join(os.tmpdir(), "manju-media-process-"));
  const storedUrls: string[] = [];
  const track = <T extends { url: string }>(stored: T): T => {
    storedUrls.push(stored.url);
    return stored;
  };

  try {
    const source = await materializeSource(sourceUrl, workDir);
    const probe = await probeVideoFile(source.filePath);
    const duration = probe.duration_sec;
    const boundaries = await detectSceneBoundaries(source.filePath, threshold, duration);
    const shots = buildShots(boundaries, duration);
    const times = pickKeyframeTimes(shots, duration);
    const notes: string[] = [];
    if (!boundaries.length) notes.push("未检测到明显镜头切换，已按时间等距抽帧");

    const audioPath = path.join(workDir, "audio.m4a");
    const audioPromise = probe.has_audio
      ? extractAudio(source.filePath, audioPath)
      : Promise.resolve(false);

    const frameDir = path.join(workDir, "frames");
    await mkdir(frameDir, { recursive: true });

    const extracted = await mapLimit(times, 3, async (time, index) => {
      const framePath = path.join(frameDir, `keyframe-${String(index + 1).padStart(3, "0")}.jpg`);
      const ok = await extractFrame(source.filePath, time, framePath, 720);
      return ok ? { time, framePath } : null;
    });
    const frames = extracted.filter((frame): frame is { time: number; framePath: string } =>
      Boolean(frame),
    );
    if (!frames.length) throw processingError("未能抽取任何关键帧", 500);
    if (frames.length < times.length) {
      notes.push(`${times.length - frames.length} 个关键帧抽取失败，已跳过`);
    }

    const coverTime = round3(Math.min(Math.max(duration * 0.05, 0.2), 1));
    const coverPath = path.join(workDir, "cover.jpg");
    const coverExtracted = await extractFrame(source.filePath, coverTime, coverPath, 1280);

    const hasAudio = await audioPromise;
    if (probe.has_audio && !hasAudio) notes.push("音轨抽取失败，已跳过");

    const keyframes = await mapLimit(frames, 4, async (frame, index) => {
      const stored = track(
        await storeDerivative(frame.framePath, `keyframe-${index + 1}.jpg`, "image/jpeg", userId),
      );
      return {
        index: index + 1,
        time_sec: round3(frame.time),
        shot_index: shotIndexAt(shots, frame.time),
        url: stored.url,
      };
    });

    let audio: MediaAudioTrack | null = null;
    if (hasAudio) {
      try {
        const stored = track(
          await storeDerivative(audioPath, "audio.m4a", "audio/mp4", userId),
        );
        audio = {
          url: stored.url,
          mime: "audio/mp4",
          size: stored.size,
          duration_sec: round3(duration),
          codec: "aac",
        };
      } catch {
        notes.push("音轨转存失败，已跳过");
      }
    }

    let cover: MediaProcessingResult["cover"] = null;
    if (coverExtracted) {
      try {
        const stored = track(
          await storeDerivative(coverPath, "cover.jpg", "image/jpeg", userId),
        );
        cover = { time_sec: coverTime, url: stored.url };
      } catch {
        notes.push("封面帧转存失败，已使用首个关键帧");
      }
    }
    if (!cover && keyframes.length) {
      cover = { time_sec: keyframes[0].time_sec, url: keyframes[0].url };
    }
    if (!coverExtracted && keyframes.length) {
      notes.push("封面帧抽取失败，已使用首个关键帧");
    }

    return {
      source_url: sourceUrl,
      source_key: source.key,
      duration_sec: round3(duration),
      width: probe.width,
      height: probe.height,
      fps: probe.fps ? Math.round(probe.fps * 100) / 100 : undefined,
      has_audio: probe.has_audio,
      audio,
      cover,
      shots,
      keyframes,
      scene_threshold: threshold,
      notes,
      processed_at: new Date().toISOString(),
    };
  } catch (cause) {
    await Promise.all(storedUrls.map((url) => deleteStoredMedia(url).catch(() => undefined)));
    throw cause;
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
