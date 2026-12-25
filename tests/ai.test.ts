import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { IncomingHttpHeaders } from "node:http";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  analyzeImageWithVision,
  analyzeVideoFrame,
  chatCompletion,
  parseJsonLoose,
  parseShareLink,
  transcribeAudio,
  transcribeAudioDetailed,
  type SceneConfig,
} from "@/server/ai";

let server: ReturnType<typeof createServer>;
let base = "";
let lastLinkUrl = "";
let lastHeaders: IncomingHttpHeaders = {};
let lastBody: Record<string, unknown> = {};
let linkMode: "ok" | "bad-code" = "ok";
let chatRejectsJson = false;
let asrPolls = 0;
let asrCreateHeaders: IncomingHttpHeaders = {};
let asrMode: "ok" | "subtask-failed" | "task-failed" = "ok";
let asrUploadBody = "";
let asrOssKey = "";

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
}

async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  lastHeaders = req.headers;
  const pathname = new URL(req.url ?? "/", "http://local").pathname;

  if (pathname === "/api/svparse") {
    lastLinkUrl = req.url ?? "";
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify(
        linkMode === "ok"
          ? {
              code: 200,
              data: [
                {
                  type: "video",
                  title: "测试标题",
                  desc: "测试简介",
                  author: "测试作者",
                  cover: `${base}/cover.jpg`,
                  url: `${base}/video.mp4`,
                  quality: "1080p",
                  duration: "12",
                  images: [`${base}/a.jpg`],
                },
              ],
            }
          : { code: 400, data: [], message: "链接无效" },
      ),
    );
    return;
  }

  if (pathname.endsWith("/chat/completions")) {
    lastBody = JSON.parse(await readBody(req)) as Record<string, unknown>;
    if (chatRejectsJson && lastBody.response_format) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "response_format unsupported" } }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ message: { content: '```json\n{"title":"标题","summary":"概述"}\n```' } }],
      }),
    );
    return;
  }

  if (pathname === "/audio.mp3") {
    res.writeHead(200, { "content-type": "audio/mpeg" });
    res.end(Buffer.from("ID3-test-audio"));
    return;
  }

  if (pathname === "/api/v1/uploads") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        data: {
          policy: "cG9saWN5",
          signature: "signature-1",
          upload_dir: "dashscope-instant/2026-11-13/abc",
          upload_host: `${base}/upload`,
          oss_access_key_id: "oss-key",
          x_oss_object_acl: "private",
          x_oss_forbid_overwrite: "true",
        },
      }),
    );
    return;
  }

  if (pathname === "/upload") {
    asrUploadBody = await readBody(req);
    asrOssKey = "dashscope-instant/2026-11-13/abc/audio.mp3";
    res.writeHead(200, { "content-type": "application/xml" });
    res.end("<PostResponse/>");
    return;
  }

  if (pathname === "/api/v1/services/audio/asr/transcription") {
    asrCreateHeaders = req.headers;
    lastBody = JSON.parse(await readBody(req)) as Record<string, unknown>;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ output: { task_id: "task-1", task_status: "PENDING" } }));
    return;
  }

  if (pathname === "/api/v1/tasks/task-1") {
    asrPolls += 1;
    res.writeHead(200, { "content-type": "application/json" });
    const done =
      asrMode === "subtask-failed"
        ? {
            task_status: "SUCCEEDED",
            results: [
              {
                subtask_status: "FAILED",
                code: "InvalidFile.DownloadFailed",
                message: "FILE_DOWNLOAD_FAILED",
              },
            ],
          }
        : asrMode === "task-failed"
          ? { task_status: "FAILED", message: "FILE_DOWNLOAD_FAILED" }
          : {
              task_status: "SUCCEEDED",
              results: [{ transcription_url: `${base}/f/transcript.json` }],
            };
    res.end(JSON.stringify({ output: asrPolls < 2 ? { task_status: "RUNNING" } : done }));
    return;
  }

  if (pathname === "/f/transcript.json") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        transcripts: [
          {
            text: "第一句\n第二句",
            sentences: [
              { begin_time: 0, end_time: 1200, text: "第一句" },
              { begin_time: 1200, end_time: 2400, text: "第二句" },
            ],
          },
        ],
      }),
    );
    return;
  }

  res.writeHead(404, { "content-type": "application/json" });
  res.end("{}");
}

beforeAll(async () => {
  server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

function config(overrides: Partial<SceneConfig> = {}): SceneConfig {
  return {
    id: 1,
    name: "测试配置",
    provider: "test",
    endpoint: base,
    apiKey: "test-key",
    model: "test-model",
    priority: 0,
    extra: "",
    ...overrides,
  };
}

describe("模型调用层", () => {
  it("链接解析：带上 url 参数与 X-API-Key，并映射媒体字段", async () => {
    linkMode = "ok";
    const media = await parseShareLink(config({ endpoint: `${base}/api/svparse` }), "https://v.douyin.com/abc/");

    expect(lastLinkUrl).toContain("url=https%3A%2F%2Fv.douyin.com%2Fabc%2F");
    expect(lastHeaders["x-api-key"]).toBe("test-key");
    expect(media).toMatchObject({
      title: "测试标题",
      author: "测试作者",
      url: `${base}/video.mp4`,
      quality: "1080p",
      duration: 12,
    });
  });

  it("链接解析：code 不为 200 时抛错", async () => {
    linkMode = "bad-code";
    await expect(
      parseShareLink(config({ endpoint: `${base}/api/svparse` }), "https://v.douyin.com/abc/"),
    ).rejects.toThrow("链接无效");
  });

  it("对话补全：自动补 /chat/completions，并解析 Markdown 代码块里的 JSON", async () => {
    chatRejectsJson = false;
    const text = await chatCompletion(config(), [{ role: "user", content: "你好" }], { json: true });

    expect(lastBody.model).toBe("test-model");
    expect(parseJsonLoose(text)).toMatchObject({ title: "标题", summary: "概述" });
  });

  it("对话补全：接口不支持 response_format 时自动重试", async () => {
    chatRejectsJson = true;
    const text = await chatCompletion(config(), [{ role: "user", content: "你好" }], { json: true });

    expect(lastBody.response_format).toBeUndefined();
    expect(text).toContain("标题");
  });

  it("视觉理解：以 image_url 形式传入公网图片", async () => {
    chatRejectsJson = false;
    const result = await analyzeImageWithVision(config(), `${base}/photo.jpg`);
    const messages = lastBody.messages as Array<{ content: unknown }>;
    const content = messages[1].content as Array<Record<string, unknown>>;

    expect(content).toContainEqual({
      type: "image_url",
      image_url: { url: `${base}/photo.jpg` },
    });
    expect(result.data).toMatchObject({ title: "标题" });
  });

  it(
    "音频转写：先转存百炼临时空间，再用 oss:// 提交并轮询",
    async () => {
      asrPolls = 0;
      asrMode = "ok";
      asrUploadBody = "";
      const text = await transcribeAudio(
        config({ endpoint: `${base}/api/v1/services/audio/asr/transcription` }),
        `${base}/audio.mp3`,
      );

      expect(asrUploadBody).toContain('name="OSSAccessKeyId"');
      expect(asrUploadBody).toContain('name="key"');
      expect(asrUploadBody).toContain("dashscope-instant/2026-11-13/abc/audio.mp3");
      expect(asrUploadBody).toContain('filename="audio.mp3"');

      expect(asrCreateHeaders["x-dashscope-async"]).toBe("enable");
      expect(asrCreateHeaders["x-dashscope-ossresourceresolve"]).toBe("enable");
      expect(lastBody.input).toEqual({ file_urls: [`oss://${asrOssKey}`] });
      expect(text).toBe("第一句\n第二句");
      expect(asrPolls).toBeGreaterThanOrEqual(2);
    },
    20_000,
  );

  it("视频帧理解：一次调用同时请求画面描述与画面文字", async () => {
    chatRejectsJson = false;
    const result = await analyzeVideoFrame(config(), `${base}/frame.jpg`);
    const messages = lastBody.messages as Array<{ content: unknown }>;
    const content = messages[1].content as Array<Record<string, unknown>>;
    const instruction = content.find((item) => item.type === "text")?.text;

    expect(String(instruction)).toContain("text_overlay");
    expect(String(instruction)).toContain("ocr_confidence");
    expect(content).toContainEqual({
      type: "image_url",
      image_url: { url: `${base}/frame.jpg` },
    });
    expect(result.data).toMatchObject({ title: "标题" });
  });

  it(
    "音频转写：返回句子级时间戳",
    async () => {
      asrPolls = 0;
      asrMode = "ok";
      const result = await transcribeAudioDetailed(
        config({ endpoint: `${base}/api/v1/services/audio/asr/transcription` }),
        `${base}/audio.mp3`,
      );

      expect(result.text).toBe("第一句\n第二句");
      expect(result.timestamped).toBe(true);
      expect(result.segments).toEqual([
        { start_sec: 0, end_sec: 1.2, text: "第一句" },
        { start_sec: 1.2, end_sec: 2.4, text: "第二句" },
      ]);
    },
    20_000,
  );

  it(
    "音频转写：子任务下载失败时给出可读错误",
    async () => {
      asrPolls = 0;
      asrMode = "subtask-failed";
      await expect(
        transcribeAudio(
          config({ endpoint: `${base}/api/v1/services/audio/asr/transcription` }),
          `${base}/audio.mp3`,
        ),
      ).rejects.toThrow("音频文件无法被转写服务下载");
    },
    20_000,
  );

  it(
    "音频转写：任务失败信息为 FILE_DOWNLOAD_FAILED 时转成中文提示",
    async () => {
      asrPolls = 0;
      asrMode = "task-failed";
      await expect(
        transcribeAudio(
          config({ endpoint: `${base}/api/v1/services/audio/asr/transcription` }),
          `${base}/audio.mp3`,
        ),
      ).rejects.toThrow("音频文件无法被转写服务下载");
    },
    20_000,
  );
});
