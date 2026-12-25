import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { POST as ingestRoute } from "@/app/api/front/media/ingest/route";
import { POST as reverseUploadRoute } from "@/app/api/front/reverse/upload/route";
import {
  mediaKindFromMime,
  mediaKindFromName,
  mediaKindOf,
  type MediaIngestResult,
} from "@/lib/media-ingest";
import { db } from "@/server/db";
import { reverseTasks, userSessions } from "@/server/db/schema";
import { ingestMediaUrl, ingestUploadedMedia, probeMediaBuffer } from "@/server/media-ingest";
import { deleteStoredMedia } from "@/server/storage";
import { adjustUserPoints } from "@/server/user-store";

import { TestContext } from "./helpers";

const ctx = new TestContext();
let owner = 0;
let token = "";
let server: Server;
let baseUrl = "";
let png: Buffer;
let wav: Buffer;
const storedUrls: string[] = [];
const reverseTaskIds: number[] = [];

function makeWav(seconds: number): Buffer {
  const sampleRate = 8_000;
  const samples = Math.round(sampleRate * seconds);
  const dataSize = samples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

function filePart(buffer: Buffer): BlobPart {
  const bytes = new Uint8Array(buffer.byteLength);
  bytes.set(buffer);
  return bytes as BlobPart;
}

function track(media: MediaIngestResult): MediaIngestResult {
  if (media.stored) storedUrls.push(media.url);
  return media;
}

beforeAll(async () => {
  process.env.PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL || "http://127.0.0.1:3000";
  const user = await ctx.createUser("ingest");
  owner = user.id;
  token = `zz_ingest_${ctx.suffix}`.slice(0, 64);
  await db.insert(userSessions).values({
    token,
    userId: owner,
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  await adjustUserPoints({
    userId: owner,
    points: 50,
    scene: "test_topup",
    remark: "媒体入口测试预置点数",
  });

  png = await sharp({
    create: { width: 4, height: 3, channels: 3, background: { r: 200, g: 20, b: 20 } },
  })
    .png()
    .toBuffer();
  wav = makeWav(1);

  server = createServer((request, response) => {
    if (request.url?.startsWith("/clip.wav")) {
      response.writeHead(200, { "content-type": "application/octet-stream" });
      response.end(wav);
      return;
    }
    if (request.url?.startsWith("/page")) {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end("<html><body>share page</body></html>");
      return;
    }
    response.writeHead(404, { "content-type": "text/plain" });
    response.end("missing");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60_000);

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  for (const url of storedUrls) await deleteStoredMedia(url).catch(() => undefined);
  for (const id of reverseTaskIds) await db.delete(reverseTasks).where(eq(reverseTasks.id, id));
  await ctx.cleanup();
}, 60_000);

describe("媒体类型与探测", () => {
  it("按 MIME 与扩展名识别媒体类型", () => {
    expect(mediaKindFromMime("video/mp4; codecs=avc1")).toBe("video");
    expect(mediaKindFromMime("audio/mpeg")).toBe("audio");
    expect(mediaKindFromMime("image/webp")).toBe("image");
    expect(mediaKindFromMime("application/octet-stream")).toBe("unknown");
    expect(mediaKindFromName("https://cdn.example.com/a.mov?x=1")).toBe("video");
    expect(mediaKindFromName("demo.MP3")).toBe("audio");
    expect(mediaKindOf("application/octet-stream", "clip.wav")).toBe("audio");
  });

  it("图片用 sharp 读出宽高，音频用 ffprobe 读出时长与音轨", async () => {
    const image = await probeMediaBuffer(png, "image/png", "probe.png");
    expect(image).toMatchObject({ status: "ok", width: 4, height: 3, has_audio: false });

    const audio = await probeMediaBuffer(wav, "audio/wav", "tone.wav");
    if (audio.status === "missing") {
      expect(audio.note).toContain("ffprobe");
    } else {
      expect(audio.status).toBe("ok");
      expect(audio.has_audio).toBe(true);
      expect(audio.duration_sec).toBeGreaterThan(0.8);
      expect(audio.duration_sec).toBeLessThan(1.3);
    }
  });

  it("无法解码的媒体只返回失败状态，不抛异常", async () => {
    const probe = await probeMediaBuffer(new Uint8Array([1, 2, 3, 4]), "video/mp4", "broken.mp4");
    expect(["missing", "failed"]).toContain(probe.status);
    expect(probe.note).toBeTruthy();
  });
});

describe("统一 Ingest", () => {
  it("上传文件转存为站内地址并带探测结果", async () => {
    const media = track(
      await ingestUploadedMedia(new File([filePart(png)], "probe.png", { type: "image/png" }), {
        userId: owner,
      }),
    );
    expect(media.source_type).toBe("upload");
    expect(media.stored).toBe(true);
    expect(media.url).toMatch(/^\/api\/media\/media-ingest\//);
    expect(media.provider_url).toMatch(/^https?:\/\//);
    expect(media.media_type).toBe("image");
    expect(media.probe).toMatchObject({ status: "ok", width: 4, height: 3 });
  });

  it("链接下载转存与上传走同一结果结构", async () => {
    const media = track(
      await ingestMediaUrl(`${baseUrl}/clip.wav`, { userId: owner, allowPrivateHost: true }),
    );
    expect(media.source_type).toBe("url");
    expect(media.stored).toBe(true);
    expect(media.url).toMatch(/^\/api\/media\/media-ingest\//);
    expect(media.media_type).toBe("audio");
    expect(media.mime).toMatch(/^audio\/(x-)?wav$/);
    if (media.probe.status === "ok") {
      expect(media.probe.has_audio).toBe(true);
    } else {
      expect(["missing", "failed"]).toContain(media.probe.status);
    }
  });

  it("链接不是媒体或下载失败时回退原链接并标记，不阻断", async () => {
    const page = await ingestMediaUrl(`${baseUrl}/page`, {
      userId: owner,
      allowPrivateHost: true,
    });
    expect(page.stored).toBe(false);
    expect(page.url).toBe(`${baseUrl}/page`);
    expect(page.probe.status).toBe("skipped");
    expect(page.ingest_note).toContain("不是图片/视频/音频");

    const missing = await ingestMediaUrl(`${baseUrl}/missing.mp4`, {
      userId: owner,
      allowPrivateHost: true,
    });
    expect(missing.stored).toBe(false);
    expect(missing.media_type).toBe("video");
    expect(missing.ingest_note).toContain("404");
  });

  it("默认拒绝内网链接", async () => {
    await expect(ingestMediaUrl(`${baseUrl}/clip.wav`)).rejects.toMatchObject({ status: 400 });
  });
});

describe("接口入口", () => {
  it("未登录拒绝，登录后可上传并返回探测结果", async () => {
    const anonymous = await ingestRoute(
      new Request("http://local/api/front/media/ingest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/a.mp4" }),
      }),
    );
    expect(anonymous.status).toBe(401);

    const form = new FormData();
    form.append("file", new File([filePart(png)], "route.png", { type: "image/png" }));
    const authed = await ingestRoute(
      new Request("http://local/api/front/media/ingest", {
        method: "POST",
        headers: { "x-user-token": token },
        body: form,
      }),
    );
    expect(authed.status).toBe(200);
    const body = await authed.json();
    expect(body.data.media_type).toBe("image");
    expect(body.data.probe.status).toBe("ok");
    storedUrls.push(body.data.url);

    const blocked = await ingestRoute(
      new Request("http://local/api/front/media/ingest", {
        method: "POST",
        headers: { "content-type": "application/json", "x-user-token": token },
        body: JSON.stringify({ url: `${baseUrl}/clip.wav` }),
      }),
    );
    expect(blocked.status).toBe(400);
  });

  it("反推上传入口使用同一 Ingest 并写入任务分析", async () => {
    const form = new FormData();
    form.append("file", new File([filePart(png)], "reverse.png", { type: "image/png" }));
    form.append("operation", "image_prompt");
    form.append("media_type", "image");
    const response = await reverseUploadRoute(
      new Request("http://local/api/front/reverse/upload", {
        method: "POST",
        headers: { "x-user-token": token },
        body: form,
      }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.media.stored).toBe(true);
    expect(body.data.media.source_type).toBe("upload");
    expect(body.data.analysis.media_ingest.url).toBe(body.data.media.url);
    reverseTaskIds.push(body.data.task_id);
    storedUrls.push(body.data.media.url);
  });
});
