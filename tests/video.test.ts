import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { IncomingHttpHeaders } from "node:http";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createVideoTask, pollVideoTask, type VideoConfig } from "@/server/video";

let server: ReturnType<typeof createServer>;
let base = "";
let lastHeaders: IncomingHttpHeaders = {};
let lastBody: Record<string, unknown> = {};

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
  if (req.method === "POST") {
    lastBody = JSON.parse(await readBody(req)) as Record<string, unknown>;
  }

  if (pathname === "/api/v1/services/aigc/video-generation/video-synthesis") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ output: { task_id: "dash-1", task_status: "PENDING" } }));
    return;
  }
  if (pathname === "/api/v1/tasks/dash-1") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        output: { task_status: "SUCCEEDED", video_url: "https://cdn.example.com/dash.mp4" },
      }),
    );
    return;
  }

  if (pathname === "/api/v3/contents/generations/tasks") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "ark-1" }));
    return;
  }
  if (pathname === "/api/v3/contents/generations/tasks/ark-1") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        status: "succeeded",
        content: { video_url: "https://cdn.example.com/ark.mp4" },
      }),
    );
    return;
  }

  if (pathname === "/v1/videos/generations") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "grok-1" }));
    return;
  }
  if (pathname === "/v1/videos/generations/grok-1") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        status: "completed",
        data: { video_url: "https://cdn.example.com/grok.mp4" },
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

function config(overrides: Partial<VideoConfig> = {}): VideoConfig {
  return {
    id: 1,
    name: "测试视频接口",
    provider: "test",
    endpoint: base,
    apiKey: "test-key",
    model: "test-model",
    priority: 0,
    extra: "",
    ...overrides,
  };
}

describe("视频生成适配", () => {
  it("阿里 DashScope：提交 size/duration，并解析 task 结果", async () => {
    const config1 = config({
      provider: "aliyun_pixverse",
      endpoint: `${base}/api/v1/services/aigc/video-generation/video-synthesis`,
      model: "pixverse/pixverse-c1-t2v",
      extra: JSON.stringify({ image_model: "pixverse/pixverse-c1-it2v" }),
    });

    const created = await createVideoTask(config1, {
      prompt: "测试镜头",
      aspectRatio: "16:9",
      resolution: "720p",
      duration: 5,
      referenceUrls: [`${base}/ref.png`],
    });

    expect(created.taskId).toBe("dash-1");
    expect(created.state).toBe("running");
    expect(lastHeaders["x-dashscope-async"]).toBe("enable");
    expect(lastBody).toMatchObject({
      model: "pixverse/pixverse-c1-it2v",
      input: { prompt: "测试镜头", img_url: `${base}/ref.png` },
      parameters: { size: "1280*720", duration: 5 },
    });

    const polled = await pollVideoTask(config1, "dash-1");
    expect(polled.state).toBe("succeeded");
    expect(polled.assets[0]?.url).toBe("https://cdn.example.com/dash.mp4");
    expect(polled.assets[0]?.mime).toBe("video/mp4");
  });

  it("阿里万相 3.0：按 wan3 协议提交 media 与分辨率/画幅参数", async () => {
    const configWan = config({
      provider: "aliyun_wan",
      endpoint: `${base}/api/v1/services/aigc/video-generation/video-synthesis`,
      model: "wan3.0-video",
      params: { resolution: "720P" },
    });

    const created = await createVideoTask(configWan, {
      prompt: "万相测试镜头",
      aspectRatio: "9:16",
      resolution: "480p",
      duration: 5,
      referenceUrls: [`${base}/ref.png`],
    });

    expect(created.taskId).toBe("dash-1");
    expect(created.state).toBe("running");
    expect(lastHeaders["x-dashscope-async"]).toBe("enable");
    expect(lastBody).toMatchObject({
      model: "wan3.0-video",
      input: {
        prompt: "万相测试镜头",
        media: [{ type: "first_frame", url: `${base}/ref.png` }],
      },
      parameters: {
        resolution: "480P",
        ratio: "9:16",
        duration: 5,
        audio: true,
        prompt_extend: true,
        watermark: false,
      },
    });

    const polled = await pollVideoTask(configWan, "dash-1");
    expect(polled.state).toBe("succeeded");
    expect(polled.assets[0]?.url).toBe("https://cdn.example.com/dash.mp4");
  });

  it("即梦 Ark：content 数组提交并按 id 轮询", async () => {
    const config2 = config({
      provider: "duomi_jimeng",
      endpoint: `${base}/api/v3/contents/generations/tasks`,
      model: "doubao-seedance-2-0",
    });

    const created = await createVideoTask(config2, {
      prompt: "分镜测试",
      aspectRatio: "9:16",
      resolution: "1080p",
      duration: 10,
      referenceUrls: [`${base}/ref.png`],
    });

    expect(created.taskId).toBe("ark-1");
    expect(lastBody).toMatchObject({
      model: "doubao-seedance-2-0",
      content: [
        { type: "text", text: "分镜测试" },
        { type: "image_url", image_url: { url: `${base}/ref.png` } },
      ],
      ratio: "9:16",
      duration: 10,
    });

    const polled = await pollVideoTask(config2, "ark-1");
    expect(polled.state).toBe("succeeded");
    expect(polled.assets[0]?.url).toBe("https://cdn.example.com/ark.mp4");
  });

  it("通用 OpenAI 风格：提交提示词并从嵌套字段提取视频地址", async () => {
    const config3 = config({
      provider: "duomi_grok",
      endpoint: `${base}/v1/videos/generations`,
      model: "veo3.1-fast",
    });

    const created = await createVideoTask(config3, {
      prompt: "通用测试",
      aspectRatio: "16:9",
      resolution: "720p",
      duration: 5,
    });

    expect(created.taskId).toBe("grok-1");
    expect(lastBody).toMatchObject({
      model: "veo3.1-fast",
      prompt: "通用测试",
      aspect_ratio: "16:9",
      duration: 5,
    });

    const polled = await pollVideoTask(config3, "grok-1");
    expect(polled.state).toBe("succeeded");
    expect(polled.assets[0]?.url).toBe("https://cdn.example.com/grok.mp4");
  });
});
