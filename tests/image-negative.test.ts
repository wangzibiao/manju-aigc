import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { createImageTask, type ImageConfig } from "@/server/image";

type Captured = { body: Record<string, unknown> };

let close: (() => Promise<void>) | null = null;

afterEach(async () => {
  await close?.();
  close = null;
});

async function startMock(captured: Captured): Promise<string> {
  const server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      captured.body = JSON.parse(raw || "{}") as Record<string, unknown>;
      response.setHeader("Content-Type", "application/json");
      response.end(
        JSON.stringify({ data: [{ url: "https://example.com/generated.png" }] }),
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  close = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  return `http://127.0.0.1:${port}/v1/images/generations`;
}

function configWith(endpoint: string, negative: string): ImageConfig {
  return {
    id: 1,
    name: "测试图片接口",
    provider: "mock",
    endpoint,
    apiKey: "",
    model: "gpt-image-1",
    priority: 0,
    extra: JSON.stringify({ negative_prompt: negative }),
  };
}

describe("逐图负向提示词", () => {
  it("请求级负向词与后台配置合并后传给生图接口", async () => {
    const captured: Captured = { body: {} };
    const endpoint = await startMock(captured);

    const result = await createImageTask(configWith(endpoint, "后台负向"), {
      prompt: "一只保温杯",
      aspectRatio: "1:1",
      negativePrompt: "请求负向",
      referenceUrls: [],
    });

    expect(captured.body.prompt).toBe("一只保温杯");
    expect(captured.body.negative_prompt).toBe("后台负向，请求负向");
    expect(result.state).toBe("succeeded");
    expect(result.assets[0]?.url).toBe("https://example.com/generated.png");
  });
});
