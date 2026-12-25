import { describe, expect, it } from "vitest";

import { AiError, type SceneConfig } from "@/server/ai";
import {
  channelFromConfig,
  classifyAiError,
  inferProtocol,
  resolveAdapter,
  type Capability,
  type GenerateInput,
} from "@/server/providers";

function configOf(overrides: Partial<SceneConfig> = {}): SceneConfig {
  return {
    id: 1,
    name: "测试渠道",
    provider: "test",
    endpoint: "https://api.example.com",
    apiKey: "sk-test",
    model: "test-model",
    priority: 0,
    extra: "",
    ...overrides,
  };
}

function submit(
  capability: Capability,
  input: GenerateInput,
  overrides: Partial<SceneConfig> = {},
) {
  const channel = channelFromConfig(configOf(overrides), capability);
  return resolveAdapter(channel.protocol).buildSubmit(channel, input);
}

describe("协议推断", () => {
  it("图片按 /services/aigc/ 端点推断为 dashscope，其余为 openai-images", () => {
    expect(
      inferProtocol(
        "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation",
        "image.generate",
      ),
    ).toBe("dashscope");
    expect(inferProtocol("https://duomiapi.com/v1/images/generations", "image.generate")).toBe(
      "openai-images",
    );
  });

  it("视频按 video-synthesis / aigc 端点推断 dashscope，contents/generations 推断 ark", () => {
    expect(
      inferProtocol(
        "https://dashscope.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis",
        "video.generate",
      ),
    ).toBe("dashscope");
    expect(
      inferProtocol("https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks", "video.generate"),
    ).toBe("ark");
    expect(inferProtocol("https://api.example.com/v1/videos", "video.generate")).toBe("generic");
  });
});

describe("DashScope 适配器", () => {
  it("多模态编辑把参考图与提示词组装进 messages", () => {
    const request = submit(
      "image.generate",
      {
        capability: "image.generate",
        prompt: "换成红色连衣裙",
        referenceUrls: ["https://img.example.com/a.png", "https://img.example.com/b.png"],
        count: 2,
      },
      {
        protocol: "dashscope",
        endpoint: "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation",
        model: "qwen-image-edit",
      },
    );

    const body = request.body as {
      model: string;
      input: { messages: Array<{ role: string; content: Array<Record<string, string>> }> };
      parameters: { n: number };
    };
    expect(body.model).toBe("qwen-image-edit");
    expect(body.input.messages[0].content).toEqual([
      { image: "https://img.example.com/a.png" },
      { image: "https://img.example.com/b.png" },
      { text: "换成红色连衣裙" },
    ]);
    expect(body.parameters.n).toBe(2);
    expect(request.headers["X-DashScope-Async"]).toBeUndefined();
  });

  it("文生图使用异步头，且参考图写入 ref_img", () => {
    const request = submit(
      "image.generate",
      {
        capability: "image.generate",
        prompt: "商业产品图",
        aspectRatio: "1:1",
        resolution: "2k",
        referenceUrls: ["https://img.example.com/ref.png"],
      },
      {
        protocol: "dashscope",
        endpoint: "https://dashscope.aliyuncs.com/api/v1/services/aigc/text2image/image-synthesis",
      },
    );

    const body = request.body as {
      input: { prompt: string; ref_img?: string };
      parameters: { size: string };
    };
    expect(request.headers["X-DashScope-Async"]).toBe("enable");
    expect(body.input.ref_img).toBe("https://img.example.com/ref.png");
    expect(body.parameters.size).toBe("1536*1536");
  });

  it("提交响应解析出任务 ID，状态归一为 running", () => {
    const channel = channelFromConfig(
      configOf({
        protocol: "dashscope",
        endpoint: "https://dashscope.aliyuncs.com/api/v1/services/aigc/text2image/image-synthesis",
      }),
      "image.generate",
    );
    const outcome = resolveAdapter(channel.protocol).parseSubmit(
      channel,
      { output: { task_id: "task-1", task_status: "PENDING" } },
      200,
    );
    expect(outcome).toMatchObject({ status: "running", providerTaskId: "task-1" });
  });
});

describe("DashScope 万相 3.0 视频", () => {
  const wanConfig = (params?: Record<string, unknown>) =>
    configOf({
      provider: "aliyun_wan",
      protocol: "dashscope",
      endpoint:
        "https://llm-test.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis",
      model: "wan3.0-video",
      params,
    });

  it("按 wan3 协议组装 media 与分辨率/画幅/时长/音频参数", () => {
    const request = submit(
      "video.generate",
      {
        capability: "video.generate",
        prompt: "海边日落延时摄影",
        aspectRatio: "9:16",
        resolution: "1080P",
        duration: 8,
        referenceUrls: ["https://img.example.com/first.png"],
      },
      wanConfig(),
    );
    const body = request.body as {
      model: string;
      input: { prompt: string; media?: Array<{ type: string; url: string }> };
      parameters: Record<string, unknown>;
    };
    expect(request.headers["X-DashScope-Async"]).toBe("enable");
    expect(request.headers.Authorization).toBe("Bearer sk-test");
    expect(body.model).toBe("wan3.0-video");
    expect(body.input.media).toEqual([
      { type: "first_frame", url: "https://img.example.com/first.png" },
    ]);
    expect(body.parameters).toEqual({
      resolution: "1080P",
      ratio: "9:16",
      duration: 8,
      audio: true,
      prompt_extend: true,
      watermark: false,
    });
  });

  it("多张参考图标记为 reference_image，未传分辨率默认 720P 且时长夹在 2-30", () => {
    const request = submit(
      "video.generate",
      {
        capability: "video.generate",
        prompt: "多参考图生成",
        duration: 99,
        referenceUrls: ["https://img.example.com/a.png", "https://img.example.com/b.png"],
      },
      wanConfig({ audio: false }),
    );
    const body = request.body as {
      input: { media?: Array<{ type: string; url: string }> };
      parameters: Record<string, unknown>;
    };
    expect(body.input.media?.every((item) => item.type === "reference_image")).toBe(true);
    expect(body.parameters.resolution).toBe("720P");
    expect(body.parameters.ratio).toBe("adaptive");
    expect(body.parameters.duration).toBe(30);
    expect(body.parameters.audio).toBe(false);
  });

  it("非 wan3 的百炼视频渠道保持原有 img_url 请求体", () => {
    const request = submit(
      "video.generate",
      {
        capability: "video.generate",
        prompt: "爱诗视频",
        duration: 5,
        referenceUrls: ["https://img.example.com/ref.png"],
      },
      {
        provider: "aliyun_pixverse",
        protocol: "dashscope",
        endpoint:
          "https://llm-test.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis",
        model: "pixverse/pixverse-c1-t2v",
      },
    );
    const body = request.body as { input: { img_url?: string } };
    expect(body.input.img_url).toBe("https://img.example.com/ref.png");
  });

  it("轮询响应解析 output.video_url", () => {
    const channel = channelFromConfig(wanConfig(), "video.generate");
    const outcome = resolveAdapter(channel.protocol).parsePoll(
      channel,
      {
        output: {
          task_status: "SUCCEEDED",
          video_url: "https://cdn.example.com/wan.mp4",
        },
      },
      200,
    );
    expect(outcome).toMatchObject({
      status: "succeeded",
      assets: [{ url: "https://cdn.example.com/wan.mp4", mime: "video/mp4" }],
    });
  });
});

describe("OpenAI 兼容适配器", () => {
  it("参考图、负向与尺寸按参数映射写入请求体", () => {
    const request = submit(
      "image.generate",
      {
        capability: "image.generate",
        prompt: "白底商品图",
        negativePrompt: "模糊",
        aspectRatio: "3:4",
        count: 1,
        referenceUrls: ["https://img.example.com/ref.png"],
      },
      {
        protocol: "openai-images",
        endpoint: "https://duomiapi.com/v1/images/generations",
        model: "gpt-image-2",
      },
    );

    const body = request.body as {
      size: string;
      image: string;
      negative_prompt: string;
    };
    expect(body.size).toBe("1024x1536");
    expect(body.image).toBe("https://img.example.com/ref.png");
    expect(body.negative_prompt).toBe("模糊");
  });

  it("ark 轮询地址替换 {id} 后不被 URL 编码", () => {
    const channel = channelFromConfig(
      configOf({
        protocol: "ark",
        endpoint: "https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks",
        params: { poll_path: "/api/v3/contents/generations/tasks/{id}" },
      }),
      "video.generate",
    );
    const request = resolveAdapter(channel.protocol).buildPoll(channel, "task-9");
    expect(request.url).toBe(
      "https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/task-9",
    );
    expect(request.url).not.toContain("%7B");
  });

  it("参数映射 auth=x-api-key 时改用 x-api-key 头", () => {
    const request = submit(
      "image.generate",
      { capability: "image.generate", prompt: "头部测试" },
      { protocol: "generic", params: { auth: "x-api-key" } },
    );
    expect(request.headers["x-api-key"]).toBe("sk-test");
    expect(request.headers.Authorization).toBeUndefined();
  });

  it("state_map 可把自定义状态归一为 succeeded", () => {
    const channel = channelFromConfig(
      configOf({
        protocol: "openai-images",
        endpoint: "https://duomiapi.com/v1/images/generations",
        params: { state_map: { 已完成: "succeeded" } },
      }),
      "image.generate",
    );
    const outcome = resolveAdapter(channel.protocol).parsePoll(
      channel,
      { status: "已完成", data: [{ url: "https://img.example.com/done.png" }] },
      200,
    );
    expect(outcome).toMatchObject({ status: "succeeded" });
  });

  it("poll_path 支持 {id} 占位，覆盖默认轮询地址", () => {
    const channel = channelFromConfig(
      configOf({
        protocol: "openai-images",
        endpoint: "https://duomiapi.com/v1/images/generations",
        params: { poll_path: "/api/tasks/{id}" },
      }),
      "image.generate",
    );
    const request = resolveAdapter(channel.protocol).buildPoll(channel, "abc");
    expect(request.url).toBe("https://duomiapi.com/api/tasks/abc");
  });
});

describe("多米响应解析", () => {
  it("图片结果在 data.images[].url", () => {
    const channel = channelFromConfig(
      configOf({
        protocol: "openai-images",
        endpoint: "https://duomiapi.com/v1/images/generations?async=true",
        params: { poll_path: "/v1/tasks/{id}" },
      }),
      "image.generate",
    );
    const adapter = resolveAdapter(channel.protocol);
    const outcome = adapter.parsePoll(
      channel,
      {
        id: "t-1",
        state: "succeeded",
        data: { images: [{ url: "https://cdn.example.com/0.png", file_name: "0.png" }] },
      },
      200,
    );
    expect(outcome).toMatchObject({
      status: "succeeded",
      assets: [{ url: "https://cdn.example.com/0.png" }],
    });
    expect(adapter.buildPoll(channel, "t-1").url).toBe("https://duomiapi.com/v1/tasks/t-1");
  });

  it("视频结果在 data.videos[].url", () => {
    const channel = channelFromConfig(
      configOf({
        protocol: "generic",
        endpoint: "https://duomiapi.com/v1/videos/generations",
        params: { poll_path: "/v1/tasks/{id}" },
      }),
      "video.generate",
    );
    const outcome = resolveAdapter(channel.protocol).parsePoll(
      channel,
      {
        id: "t-2",
        state: "succeeded",
        data: { videos: [{ url: "https://cdn.example.com/clip.mp4?sig=1" }] },
      },
      200,
    );
    expect(outcome).toMatchObject({
      status: "succeeded",
      assets: [{ mime: "video/mp4" }],
    });
  });
});

describe("错误分类", () => {
  it("按 HTTP 状态与显式 kind 归类", () => {
    expect(classifyAiError(new AiError("未授权", 401))).toBe("auth");
    expect(classifyAiError(new AiError("限流", 429))).toBe("rate_limit");
    expect(classifyAiError(new AiError("网关错误", 502))).toBe("upstream");
    expect(classifyAiError(new AiError("超时", 504, "timeout"))).toBe("timeout");
    expect(classifyAiError(new Error("网络中断"))).toBe("network");
    expect(classifyAiError(new AiError("缺少参数", 400))).toBe("config");
  });
});
