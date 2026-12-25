import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { AudioCue } from "@/lib/viral-clone-audio";
import {
  ASSEMBLY_FPS,
  ASSEMBLY_HEIGHT,
  ASSEMBLY_SHOT_SECONDS,
  ASSEMBLY_WIDTH,
} from "@/lib/viral-clone-assembly";
import { buildSrt } from "@/lib/viral-clone-audio";
import {
  resolveLocalMedia,
  storageKeyFromUrl,
  storageRedirectUrl,
} from "@/server/storage";

const MAX_SOURCE_BYTES = 200 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const PROBE_TIMEOUT_MS = 30_000;
const SEGMENT_TIMEOUT_MS = 180_000;
const CONCAT_TIMEOUT_MS = 60_000;
const FINAL_TIMEOUT_MS = 240_000;
const TOOL_MAX_BUFFER = 8 * 1024 * 1024;
const FADE_SECONDS = 0.2;
const SUBTITLE_STYLE =
  "FontName=Microsoft YaHei,FontSize=18,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=2,Shadow=0,Alignment=2,MarginV=56";

export type AssemblyRenderInput = {
  shots: { index: number; video_url: string; audio_url: string }[];
  cues: AudioCue[];
  bgm: { url: string; volume: number } | null;
};

export type RenderedAssembly = {
  video: Uint8Array;
  cover: Uint8Array | null;
  duration_sec: number;
  width: number;
  height: number;
  fps: number;
  notes: string[];
};

type ProbeResult = {
  format?: { duration?: string };
  streams?: {
    codec_type?: string;
    width?: number;
    height?: number;
    avg_frame_rate?: string;
    disposition?: { attached_pic?: number };
  }[];
};

function mediaError(
  message: string,
  status: 400 | 404 | 409 | 413 | 422 | 502 | 503 | 504 = 400,
): Error {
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
  return lines.length ? lines[lines.length - 1]! : "";
}

function toolError(label: string, cause: unknown): Error {
  const error = cause as {
    code?: string;
    killed?: boolean;
    signal?: string;
    stderr?: string;
    message?: string;
  };
  if (error?.code === "ENOENT") {
    return mediaError(
      `未找到 ${label} 可执行文件，请安装 ffmpeg 或配置 FFMPEG_PATH/FFPROBE_PATH`,
      503,
    );
  }
  if (error?.killed || error?.signal === "SIGTERM") {
    return mediaError(`${label}处理超时，请稍后重试`, 504);
  }
  const detail = lastLine(error?.stderr) || error?.message || "未知错误";
  return mediaError(`${label}失败：${detail}`, 502);
}

function runTool(
  tool: string,
  args: string[],
  timeoutMs: number,
  cwd?: string,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      tool,
      args,
      {
        timeout: timeoutMs,
        maxBuffer: TOOL_MAX_BUFFER,
        windowsHide: true,
        encoding: "utf8",
        cwd,
      },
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

function isPrivateHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    return true;
  }
  if (host === "::1" || host === "::" || host === "0:0:0:0:0:0:0:1") return true;
  if (host === "0.0.0.0") return true;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) return false;
  const octets = ipv4.slice(1).map(Number);
  if (octets.some((item) => !Number.isSafeInteger(item) || item < 0 || item > 255)) return true;
  const [a, b] = octets as [number, number, number, number];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function safeExtension(url: string): string {
  try {
    const ext = path.extname(new URL(url).pathname).toLowerCase();
    return /^\.(mp4|m4v|mov|webm|mp3|m4a|wav|aac|ogg|jpg|jpeg|png|webp)$/.test(ext)
      ? ext
      : ".bin";
  } catch {
    return ".bin";
  }
}

async function downloadToFile(
  url: string,
  workDir: string,
  name: string,
  accept: "video" | "audio" | "image",
): Promise<string> {
  const target = path.join(workDir, `${name}${safeExtension(url)}`);
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  } catch (cause) {
    throw mediaError(
      `${accept === "video" ? "视频" : accept === "audio" ? "音频" : "图片"}下载失败：${
        cause instanceof Error ? cause.message : "网络不可达"
      }`,
      502,
    );
  }
  if (!response.ok) {
    throw mediaError(
      `${accept === "video" ? "视频" : accept === "audio" ? "音频" : "图片"}下载失败：HTTP ${response.status}`,
      502,
    );
  }
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_SOURCE_BYTES) {
    throw mediaError("素材文件超过 200MB，无法合成", 413);
  }
  const buffer = new Uint8Array(await response.arrayBuffer());
  if (!buffer.byteLength) throw mediaError("素材文件为空，无法合成", 422);
  if (buffer.byteLength > MAX_SOURCE_BYTES) {
    throw mediaError("素材文件超过 200MB，无法合成", 413);
  }
  await writeFile(target, buffer);
  return target;
}

async function materialize(
  url: string,
  workDir: string,
  name: string,
  accept: "video" | "audio" | "image",
): Promise<string> {
  const clean = url.trim();
  if (!clean) throw mediaError("缺少素材地址，请先完成上游步骤", 409);
  const key = storageKeyFromUrl(clean);
  if (key) {
    const local = await resolveLocalMedia(key.split("/"));
    if (local) return local.filePath;
    const signed = await storageRedirectUrl(key);
    if (!signed) throw mediaError("素材不存在或已过期，请重新生成", 404);
    return downloadToFile(signed, workDir, name, accept);
  }
  if (!/^https?:\/\//i.test(clean)) {
    throw mediaError("不支持的素材地址，仅支持站内媒体或公网 http(s) 地址", 400);
  }
  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    throw mediaError("素材地址格式不正确", 400);
  }
  if (parsed.username || parsed.password) throw mediaError("素材地址不能携带认证信息", 400);
  if (isPrivateHost(parsed.hostname)) throw mediaError("素材地址不允许指向内网地址", 400);
  return downloadToFile(clean, workDir, name, accept);
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function parseRate(value: string | undefined): number {
  if (!value) return 0;
  const [rawNum, rawDen] = value.split("/");
  const num = Number(rawNum);
  const den = Number(rawDen);
  if (Number.isFinite(num) && Number.isFinite(den) && den > 0) return num / den;
  return Number.isFinite(num) && num > 0 ? num : 0;
}

async function probeFinal(filePath: string): Promise<{
  duration_sec: number;
  width: number;
  height: number;
  fps: number;
}> {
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
    throw mediaError("成片探测结果解析失败", 422);
  }
  const video = (parsed.streams ?? []).find(
    (stream) => stream.codec_type === "video" && stream.disposition?.attached_pic !== 1,
  );
  if (!video) throw mediaError("成片没有视频轨，请检查素材是否可解码", 422);
  const duration = Number(parsed.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw mediaError("无法读取成片时长", 422);
  }
  return {
    duration_sec: round3(duration),
    width: Number(video.width) || ASSEMBLY_WIDTH,
    height: Number(video.height) || ASSEMBLY_HEIGHT,
    fps: Math.round(parseRate(video.avg_frame_rate) || ASSEMBLY_FPS),
  };
}

/** 把已配音镜头合成为 9:16 成片：统一规格、拼接、烧字幕、混 BGM、抽封面。 */
export async function renderAssembly(input: AssemblyRenderInput): Promise<RenderedAssembly> {
  const workDir = await mkdtemp(path.join(os.tmpdir(), "manju-viral-assembly-"));
  const notes: string[] = [];
  try {
    const shots = [...input.shots].sort((a, b) => a.index - b.index);
    if (!shots.length) throw mediaError("没有可合成的镜头", 400);
    const segments: string[] = [];

    for (const shot of shots) {
      const videoPath = await materialize(
        shot.video_url,
        workDir,
        `shot-${String(shot.index).padStart(2, "0")}-video`,
        "video",
      );
      const audioPath = await materialize(
        shot.audio_url,
        workDir,
        `shot-${String(shot.index).padStart(2, "0")}-audio`,
        "audio",
      );
      const segment = `segment-${String(shot.index).padStart(3, "0")}.mp4`;
      const filters = [
        `[0:v]scale=${ASSEMBLY_WIDTH}:${ASSEMBLY_HEIGHT}:force_original_aspect_ratio=decrease,` +
          `pad=${ASSEMBLY_WIDTH}:${ASSEMBLY_HEIGHT}:(ow-iw)/2:(oh-ih)/2:color=0x101010,` +
          `setsar=1,fps=${ASSEMBLY_FPS},` +
          `tpad=stop_mode=clone:stop_duration=${ASSEMBLY_SHOT_SECONDS},` +
          `trim=duration=${ASSEMBLY_SHOT_SECONDS},setpts=PTS-STARTPTS,` +
          `fade=t=in:st=0:d=${FADE_SECONDS},` +
          `fade=t=out:st=${ASSEMBLY_SHOT_SECONDS - FADE_SECONDS}:d=${FADE_SECONDS}[v]`,
        `[1:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
          `apad=whole_dur=${ASSEMBLY_SHOT_SECONDS},` +
          `atrim=duration=${ASSEMBLY_SHOT_SECONDS},asetpts=PTS-STARTPTS[a]`,
      ].join(";");
      try {
        await runTool(
          ffmpegPath(),
          [
            "-hide_banner",
            "-nostdin",
            "-loglevel",
            "error",
            "-y",
            "-i",
            videoPath,
            "-i",
            audioPath,
            "-filter_complex",
            filters,
            "-map",
            "[v]",
            "-map",
            "[a]",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "22",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-ar",
            "44100",
            "-ac",
            "2",
            "-t",
            String(ASSEMBLY_SHOT_SECONDS),
            "-movflags",
            "+faststart",
            segment,
          ],
          SEGMENT_TIMEOUT_MS,
          workDir,
        );
      } catch (cause) {
        throw toolError(`ffmpeg 处理镜头 ${shot.index}`, cause);
      }
      segments.push(segment);
    }

    const concatList = segments.map((name) => `file '${name}'`).join("\n");
    await writeFile(path.join(workDir, "concat.txt"), `${concatList}\n`, "utf8");
    try {
      await runTool(
        ffmpegPath(),
        ["-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", "concat.txt", "-c", "copy", "base.mp4"],
        CONCAT_TIMEOUT_MS,
        workDir,
      );
    } catch (cause) {
      throw toolError("ffmpeg 拼接", cause);
    }

    await writeFile(path.join(workDir, "subtitles.srt"), buildSrt(input.cues), "utf8");

    const finalArgs = [
      "-hide_banner",
      "-nostdin",
      "-loglevel",
      "error",
      "-y",
      "-i",
      "base.mp4",
    ];
    let bgmPath = "";
    if (input.bgm?.url) {
      bgmPath = await materialize(input.bgm.url, workDir, "bgm", "audio");
      finalArgs.push("-stream_loop", "-1", "-i", bgmPath);
    }
    const volume = Math.min(100, Math.max(0, Math.round(input.bgm?.volume ?? 0)));
    const subtitle =
      `[0:v]subtitles=subtitles.srt:force_style='${SUBTITLE_STYLE}'[v]`;
    const graph = input.bgm?.url
      ? `${subtitle};[1:a]volume=${(volume / 100).toFixed(2)},aresample=44100,` +
        `aformat=sample_fmts=fltp:channel_layouts=stereo[bgm];` +
        `[0:a][bgm]amix=inputs=2:duration=first:normalize=0[a]`
      : subtitle;
    finalArgs.push("-filter_complex", graph, "-map", "[v]", "-map", input.bgm?.url ? "[a]" : "0:a");
    finalArgs.push(
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "22",
      "-pix_fmt",
      "yuv420p",
      "-r",
      String(ASSEMBLY_FPS),
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-ar",
      "44100",
      "-ac",
      "2",
      "-movflags",
      "+faststart",
      "final.mp4",
    );
    try {
      await runTool(ffmpegPath(), finalArgs, FINAL_TIMEOUT_MS, workDir);
    } catch (cause) {
      throw toolError("ffmpeg 输出成片", cause);
    }

    const probe = await probeFinal(path.join(workDir, "final.mp4"));
    let cover: Uint8Array | null = null;
    try {
      await runTool(
        ffmpegPath(),
        [
          "-hide_banner",
          "-nostdin",
          "-loglevel",
          "error",
          "-y",
          "-ss",
          "0.5",
          "-i",
          "final.mp4",
          "-frames:v",
          "1",
          "-an",
          "-sn",
          "-q:v",
          "3",
          "cover.jpg",
        ],
        PROBE_TIMEOUT_MS,
        workDir,
      );
      const coverInfo = await stat(path.join(workDir, "cover.jpg"));
      if (coverInfo.isFile() && coverInfo.size > 0) {
        cover = new Uint8Array(await readFile(path.join(workDir, "cover.jpg")));
      }
    } catch {
      notes.push("封面抽取失败，可稍后重新合成");
    }

    const video = new Uint8Array(await readFile(path.join(workDir, "final.mp4")));
    if (!video.byteLength) throw mediaError("成片文件为空，请重试", 502);
    return { video, cover, ...probe, notes };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
