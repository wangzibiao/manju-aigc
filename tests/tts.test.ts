import { afterEach, describe, expect, it, vi } from "vitest";

import type { SceneConfig } from "@/server/ai";
import { synthesizeSpeech } from "@/server/tts";

function configOf(overrides: Partial<SceneConfig> = {}): SceneConfig {
  return {
    id: 1,
    name: "测试语音",
    provider: "aliyun_qwen_tts",
    endpoint: "https://llm-test.cn-beijing.maas.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer",
    apiKey: "sk-tts-test",
    model: "qwen-audio-3.0-tts-flash",
    priority: 0,
    extra: "",
    ...overrides,
  };
}

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  url: string;
  init: { headers?: Record<string, string> } | undefined;
  binaryType = "";
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;

  constructor(url: string, init?: { headers?: Record<string, string> }) {
    this.url = url;
    this.init = init;
    FakeWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.closed = true;
  }

  emitOpen() {
    this.onopen?.();
  }

  emit(data: unknown) {
    this.onmessage?.({ data });
  }

  emitError() {
    this.onerror?.({});
  }

  emitClose(code = 1000) {
    this.onclose?.({ code, reason: "" });
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  FakeWebSocket.instances = [];
});

describe("Qwen-Audio TTS", () => {
  it("按百炼 SpeechSynthesizer 结构提交并下载返回的音频地址", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          output: { finish_reason: "stop", audio: { url: "https://cdn.mock.local/a.mp3" } },
          usage: { characters: 4 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    fetchSpy.mockResolvedValueOnce(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "Content-Type": "audio/mpeg" },
      }),
    );

    const speech = await synthesizeSpeech({
      config: configOf({
        params: { voice: "Cherry", format: "mp3", speed: 1.2, sample_rate: 24000 },
      }),
      text: "你好   世界",
    });

    expect([...speech.buffer]).toEqual([1, 2, 3]);
    expect(speech.mime).toBe("audio/mpeg");
    expect(speech.voice).toBe("Cherry");

    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(String(url)).toBe(
      "https://llm-test.cn-beijing.maas.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer",
    );
    expect((init?.headers as Record<string, string>).authorization).toBe("Bearer sk-tts-test");
    expect(JSON.parse(String(init?.body))).toEqual({
      model: "qwen-audio-3.0-tts-flash",
      input: { text: "你好 世界", voice: "Cherry", format: "mp3", sample_rate: 24000, rate: 1.2 },
    });
    expect(String(fetchSpy.mock.calls[1]?.[0])).toBe("https://cdn.mock.local/a.mp3");
  });

  it("支持直接返回 base64 音频数据", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          output: { audio: { data: Buffer.from([9, 8, 7]).toString("base64") } },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const speech = await synthesizeSpeech({
      config: configOf({ params: { voice: "Cherry", format: "wav" } }),
      text: "测试",
    });
    expect([...speech.buffer]).toEqual([9, 8, 7]);
    expect(speech.mime).toBe("audio/wav");
  });

  it("鉴权失败映射为 409 且不泄漏密钥", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    fetchSpy.mockResolvedValueOnce(new Response("invalid api key", { status: 401 }));
    const error = await synthesizeSpeech({ config: configOf(), text: "测试" }).catch(
      (cause: unknown) => cause,
    );
    expect(error).toMatchObject({ status: 409 });
    expect(String((error as Error).message)).not.toContain("sk-tts-test");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe("CosyVoice WebSocket TTS", () => {
  const cosy = configOf({
    provider: "aliyun_cosyvoice",
    endpoint: "wss://dashscope.aliyuncs.com/api-ws/v1/inference",
    apiKey: "sk-cosy-test",
    model: "cosyvoice-v3.5-flash",
    params: { voice: "longxiaochun_v2", format: "mp3", sample_rate: 22050 },
  });

  it("完成 run-task/continue-task/finish-task 并拼接二进制音频", async () => {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const pending = synthesizeSpeech({ config: cosy, text: "你好 世界" });
    const socket = FakeWebSocket.instances[0]!;
    expect(socket.url).toBe("wss://dashscope.aliyuncs.com/api-ws/v1/inference");
    expect(socket.init?.headers?.Authorization).toBe("Bearer sk-cosy-test");
    expect(socket.binaryType).toBe("arraybuffer");

    socket.emitOpen();
    const runTask = JSON.parse(socket.sent[0]!);
    expect(runTask.header).toMatchObject({ action: "run-task", streaming: "duplex" });
    expect(runTask.payload).toMatchObject({
      task_group: "audio",
      task: "tts",
      function: "SpeechSynthesizer",
      model: "cosyvoice-v3.5-flash",
      parameters: { voice: "longxiaochun_v2", format: "mp3", sample_rate: 22050 },
    });
    expect(typeof runTask.header.task_id).toBe("string");

    socket.emit(JSON.stringify({ header: { event: "task-started" } }));
    const continueTask = JSON.parse(socket.sent[1]!);
    expect(continueTask.header.action).toBe("continue-task");
    expect(continueTask.header.task_id).toBe(runTask.header.task_id);
    expect(continueTask.payload.input.text).toBe("你好 世界");
    expect(JSON.parse(socket.sent[2]!).header.action).toBe("finish-task");

    socket.emit(new Uint8Array([1, 2, 3]).buffer);
    socket.emit(new Uint8Array([4, 5]).buffer);
    socket.emit(JSON.stringify({ header: { event: "task-finished" } }));

    const speech = await pending;
    expect([...speech.buffer]).toEqual([1, 2, 3, 4, 5]);
    expect(speech.mime).toBe("audio/mpeg");
    expect(speech.voice).toBe("longxiaochun_v2");
    expect(socket.closed).toBe(true);
  });

  it("task-failed 时抛出上游错误信息", async () => {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const pending = synthesizeSpeech({ config: cosy, text: "测试" });
    const socket = FakeWebSocket.instances[0]!;
    socket.emitOpen();
    socket.emit(
      JSON.stringify({
        header: { event: "task-failed" },
        payload: { message: "Invalid voice parameter" },
      }),
    );
    await expect(pending).rejects.toThrow("Invalid voice parameter");
    expect(socket.closed).toBe(true);
  });

  it("连接异常时返回网络错误", async () => {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const pending = synthesizeSpeech({ config: cosy, text: "测试" });
    FakeWebSocket.instances[0]!.emitError();
    await expect(pending).rejects.toMatchObject({ status: 502 });
  });
});
