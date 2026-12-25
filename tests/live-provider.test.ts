import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { chatCompletion, loadSceneConfigs, requestJson } from "@/server/ai";
import { loadImageConfigById } from "@/server/image";
import { channelFromConfig, resolveAdapter } from "@/server/providers";
import { headersOf } from "@/server/providers/shared";
import { loadVideoConfigById } from "@/server/video";
import { enqueueTask, pollTaskNow, submitTaskNow } from "@/server/tasks";
import { adjustUserPoints } from "@/server/user-store";

import { TestContext, sleep } from "./helpers";

const live = process.env.LIVE_PROVIDER_E2E === "1";

function preview(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[…]";
  if (typeof value === "string") return value.length > 160 ? `${value.slice(0, 160)}…` : value;
  if (Array.isArray(value)) return value.slice(0, 4).map((item) => preview(item, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .slice(0, 20)
        .map(([key, item]) => [key, preview(item, depth + 1)]),
    );
  }
  return value;
}

describe.skipIf(!live)("真实渠道探测", () => {
  it("DeepSeek deepseek-v4-flash 对话", async () => {
    const [config] = await loadSceneConfigs("copy_generate");
    expect(config).toBeTruthy();
    const probe = { ...config!, model: "deepseek-v4-flash" };
    const text = await chatCompletion(probe, [
      { role: "user", content: "只回复两个字：可用" },
    ]);
    console.log("[deepseek]", config!.endpoint, config!.model, "=>", JSON.stringify(text));
  }, 60_000);

  it("多米 gpt-image-2 提交响应", async () => {
    const config = await loadImageConfigById(6);
    expect(config).toBeTruthy();
    const channel = channelFromConfig(config!, "image.generate");
    const adapter = resolveAdapter(channel.protocol);
    const request = adapter.buildSubmit(channel, {
      capability: "image.generate",
      prompt: "白底商品图：一只白色陶瓷马克杯，柔和影棚光",
      aspectRatio: "1:1",
      resolution: "1k",
      count: 1,
    });
    console.log("[image] submit", request.url, channel.protocol);
    const payload = await requestJson(
      request.url,
      { method: "POST", headers: request.headers, body: JSON.stringify(request.body) },
      120_000,
      "图片生成",
    );
    console.log("[image] payload", JSON.stringify(preview(payload)));
  }, 180_000);

  it("多米 veo3.1-fast 提交响应", async () => {
    const config = await loadVideoConfigById(8);
    expect(config).toBeTruthy();
    const channel = channelFromConfig(config!, "video.generate");
    const adapter = resolveAdapter(channel.protocol);
    const request = adapter.buildSubmit(channel, {
      capability: "video.generate",
      prompt: "一只白色陶瓷马克杯在木质桌面上缓慢旋转，柔和影棚光",
      aspectRatio: "16:9",
      resolution: "720p",
      duration: 4,
    });
    console.log("[video] submit", request.url, channel.protocol);
    const payload = await requestJson(
      request.url,
      { method: "POST", headers: request.headers, body: JSON.stringify(request.body) },
      120_000,
      "视频生成",
    );
    console.log("[video] payload", JSON.stringify(preview(payload)));
  }, 180_000);
});

describe.skipIf(!live)("真实渠道轮询地址探测", () => {
  const imageId = "1559371f-d22b-1fb8-6df5-68af8c58ac2c";
  const videoId = "8db86a1c-ab1f-58a2-3766-b920d7a41040";

  async function probe(headers: Record<string, string>, id: string, candidates: string[]) {
    for (const path of candidates) {
      const url = path.replace("{id}", id);
      try {
        const payload = await requestJson(
          url,
          { method: "GET", headers },
          20_000,
          "探测",
        );
        console.log("[probe ok]", url, JSON.stringify(preview(payload)));
      } catch (cause) {
        console.log("[probe fail]", url, cause instanceof Error ? cause.message.slice(0, 140) : cause);
      }
    }
  }

  it("图片查询候选", async () => {
    const config = await loadImageConfigById(6);
    const channel = channelFromConfig(config!, "image.generate");
    await probe(headersOf(channel, false, false), imageId, [
      "https://duomiapi.com/api/tasks/{id}",
      "https://duomiapi.com/v1/images/generations/{id}",
      "https://duomiapi.com/v1/tasks/{id}",
    ]);
  }, 120_000);

  it("视频查询候选", async () => {
    const config = await loadVideoConfigById(8);
    const channel = channelFromConfig(config!, "video.generate");
    await probe(headersOf(channel, false, false), videoId, [
      "https://duomiapi.com/api/tasks/{id}",
      "https://duomiapi.com/v1/videos/generations/{id}",
      "https://duomiapi.com/v1/tasks/{id}",
    ]);
  }, 120_000);
});

describe.skipIf(!live)("视频参数变体与图片结果", () => {
  it("图片任务查询到终态", async () => {
    const config = await loadImageConfigById(6);
    const channel = channelFromConfig(config!, "image.generate");
    const id = "1559371f-d22b-1fb8-6df5-68af8c58ac2c";
    for (let i = 0; i < 10; i += 1) {
      const payload = await requestJson(
        `https://duomiapi.com/v1/tasks/${id}`,
        { method: "GET", headers: headersOf(channel, false, false) },
        20_000,
        "图片查询",
      );
      console.log("[image poll]", JSON.stringify(preview(payload)));
      if (payload.state !== "running") break;
      await new Promise((resolve) => setTimeout(resolve, 5_000));
    }
  }, 120_000);

  it("veo3.1-fast 参数变体", async () => {
    const config = await loadVideoConfigById(8);
    const channel = channelFromConfig(config!, "video.generate");
    const variants: Record<string, unknown>[] = [
      { model: channel.model, prompt: "白色马克杯缓慢旋转" },
      { model: channel.model, prompt: "白色马克杯缓慢旋转", duration: 8 },
      {
        model: channel.model,
        prompt: "白色马克杯缓慢旋转",
        duration: 8,
        aspect_ratio: "16:9",
      },
      {
        model: channel.model,
        prompt: "白色马克杯缓慢旋转",
        duration: 8,
        aspect_ratio: "16:9",
        resolution: "720p",
      },
    ];
    for (const [index, body] of variants.entries()) {
      try {
        const payload = await requestJson(
          channel.endpoint,
          {
            method: "POST",
            headers: headersOf(channel, true, false),
            body: JSON.stringify(body),
          },
          60_000,
          `视频变体${index + 1}`,
        );
        console.log(`[video v${index + 1}]`, JSON.stringify(body), "=>", JSON.stringify(preview(payload)));
      } catch (cause) {
        console.log(`[video v${index + 1}]`, JSON.stringify(body), "fail", cause instanceof Error ? cause.message.slice(0, 200) : cause);
      }
    }
  }, 180_000);
});

describe.skipIf(!live)("视频变体结果", () => {
  it("轮询四个变体任务", async () => {
    const config = await loadVideoConfigById(8);
    const channel = channelFromConfig(config!, "video.generate");
    const ids = [
      "76864046-f269-cb8e-c5c3-fa8c67fd1bb9",
      "eea16cac-01cf-d385-65f6-bf4f258b12cc",
      "64ff5a37-c06f-f9c4-73be-d512bef056d5",
      "1667c14e-8ace-61fd-077b-90901b6c056f",
    ];
    for (const id of ids) {
      const payload = await requestJson(
        `https://duomiapi.com/v1/tasks/${id}`,
        { method: "GET", headers: headersOf(channel, false, false) },
        20_000,
        "视频查询",
      );
      console.log(`[video poll ${id.slice(0, 8)}]`, JSON.stringify(preview(payload)));
    }
  }, 120_000);
});

describe.skipIf(!live)("等待视频完成", () => {
  it("轮询直到四个变体出现终态", async () => {
    const config = await loadVideoConfigById(8);
    const channel = channelFromConfig(config!, "video.generate");
    const pending = new Map<string, boolean>([
      ["76864046-f269-cb8e-c5c3-fa8c67fd1bb9", true],
      ["eea16cac-01cf-d385-65f6-bf4f258b12cc", true],
      ["64ff5a37-c06f-f9c4-73be-d512bef056d5", true],
      ["1667c14e-8ace-61fd-077b-90901b6c056f", true],
    ]);
    for (let round = 0; round < 30 && pending.size; round += 1) {
      for (const id of [...pending.keys()]) {
        const payload = await requestJson(
          `https://duomiapi.com/v1/tasks/${id}`,
          { method: "GET", headers: headersOf(channel, false, false) },
          20_000,
          "视频查询",
        );
        if (payload.state !== "running") {
          console.log(`[video done ${id.slice(0, 8)}]`, JSON.stringify(preview(payload)));
          pending.delete(id);
        }
      }
      if (pending.size) await new Promise((resolve) => setTimeout(resolve, 10_000));
    }
    console.log("[video pending]", [...pending.keys()]);
  }, 360_000);
});

describe.skipIf(!live)("队列真实出图/出片", () => {
  const ctx = new TestContext();
  let user: Awaited<ReturnType<TestContext["createUser"]>>;

  beforeAll(async () => {
    user = await ctx.createUser("live");
    await adjustUserPoints({
      userId: user.id,
      points: 100,
      scene: "test_topup",
      remark: "真实链路测试点数",
    });
  }, 60_000);

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("图片：入队 → 提交 → 轮询 → 成功资产", async () => {
    const task = await enqueueTask({
      userId: user.id,
      type: "image",
      provider: "duomi_gpt",
      apiConfigId: 6,
      model: "gpt-image-2",
      prompt: "白底商品图：一只白色陶瓷马克杯，柔和影棚光",
      options: { aspect_ratio: "1:1", resolution: "1k", count: 1 },
      referenceUrls: [],
      billing: { points: 20, scene: "image_generate", remark: "真实出图测试" },
    });

    let row = await submitTaskNow(task.id, { throwOnFailure: true });
    console.log("[queue image] submitted", row?.state, row?.providerTaskId, row?.message);

    for (let i = 0; i < 40 && row && ["queued", "running"].includes(row.state); i += 1) {
      await sleep(5_000);
      row = (await pollTaskNow(task.id)) ?? row;
    }
    console.log("[queue image] final", row?.state, JSON.stringify(row?.assets), row?.message);
    expect(row?.state).toBe("succeeded");
    expect(Array.isArray(row?.assets) ? row.assets.length : 0).toBeGreaterThan(0);
  }, 300_000);

  it("视频：入队 → 提交 → 轮询 → 成功资产", async () => {
    const task = await enqueueTask({
      userId: user.id,
      type: "video",
      provider: "duomi_grok",
      apiConfigId: 8,
      model: "veo3.1-fast",
      prompt: "一只白色陶瓷马克杯在木质桌面上缓慢旋转，柔和影棚光",
      options: { aspect_ratio: "16:9", resolution: "720p", duration: 8 },
      referenceUrls: [],
      billing: { points: 60, scene: "video_generate", remark: "真实出片测试" },
    });

    let row = await submitTaskNow(task.id, { throwOnFailure: true });
    console.log("[queue video] submitted", row?.state, row?.providerTaskId, row?.message);

    for (let i = 0; i < 45 && row && ["queued", "running"].includes(row.state); i += 1) {
      await sleep(10_000);
      row = (await pollTaskNow(task.id)) ?? row;
    }
    console.log("[queue video] final", row?.state, JSON.stringify(row?.assets), row?.message);
    expect(row?.state).toBe("succeeded");
    expect(Array.isArray(row?.assets) ? row.assets.length : 0).toBeGreaterThan(0);
  }, 540_000);
});
