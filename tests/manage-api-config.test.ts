import { afterAll, describe, expect, it, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";

import {
  deleteApiConfig,
  listApiConfigs,
  listVendorOpenUrls,
  saveApiConfig,
  testApiConfigConnection,
  updateApiConfigPriority,
  updateVendorApiKey,
  updateVendorOpenUrl,
} from "@/server/manage-content";

import { TestContext } from "./helpers";
import { db } from "@/server/db";
import { providerCredentials } from "@/server/db/schema";
import { resolveProviderApiKey } from "@/server/provider-credentials";
import { loadSceneConfigs } from "@/server/ai";

const ctx = new TestContext();
let createdId = 0;
let connectionId = 0;
let emptyEndpointId = 0;
let wsEndpointId = 0;
const vendorUrlKeys: string[] = [];

afterAll(async () => {
  for (const vendor of vendorUrlKeys) {
    await updateVendorOpenUrl({ vendor, open_url: "" }).catch(() => undefined);
  }
  if (createdId) await deleteApiConfig(createdId);
  if (connectionId) await deleteApiConfig(connectionId);
  if (emptyEndpointId) await deleteApiConfig(emptyEndpointId);
  if (wsEndpointId) await deleteApiConfig(wsEndpointId);
  await db
    .delete(providerCredentials)
    .where(inArray(providerCredentials.provider, ["test-channel", ctx.name("ws_provider")]));
  await ctx.cleanup();
});

const baseInput = {
  provider: "test-channel",
  scene: "image_generate",
  endpoint: "https://api.example.com/v1/images/generations",
  api_key: "sk-test",
  model: "test-model",
  status: 1,
  priority: 1,
  extra: "",
};

describe("后台接口配置的协议与参数映射", () => {
  it("保存后可按原样读回 protocol 与 params", async () => {
    const { id } = await saveApiConfig({
      ...baseInput,
      name: ctx.name("api"),
      protocol: "openai-images",
      params: '{"poll_path":"/api/tasks/{id}","image_param":"ref"}',
    });
    createdId = id;

    const row = (await listApiConfigs()).find((item) => item.id === id);
    expect(row?.protocol).toBe("openai-images");
    expect(row?.params).toBe('{"poll_path":"/api/tasks/{id}","image_param":"ref"}');
  });

  it("参数映射不是 JSON 对象时拒绝保存", async () => {
    await expect(
      saveApiConfig({
        ...baseInput,
        name: ctx.name("api_bad"),
        protocol: "generic",
        params: "[1,2]",
      }),
    ).rejects.toThrow("参数映射需为 JSON 对象");
  });

  it("连接测试不泄漏密钥，并区分成功、鉴权失败、可达异常与网络不可达", async () => {
    const secret = "sk-secret-conn-test";
    const saved = await saveApiConfig({
      ...baseInput,
      name: ctx.name("api_conn"),
      endpoint: "https://conn.mock.local/v1/images",
      api_key: secret,
      priority: 5,
    });
    connectionId = saved.id;

    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      fetchSpy.mockResolvedValueOnce(
        new Response('{"ok":true}', { status: 200, headers: { "Content-Type": "application/json" } }),
      );
      const okResult = await testApiConfigConnection(connectionId);
      expect(okResult).toMatchObject({ ok: true, reachable: true, httpStatus: 200 });
      expect(okResult.message).toContain("连接成功");
      expect(JSON.stringify(okResult)).not.toContain(secret);
      const [url, init] = fetchSpy.mock.calls[0] ?? [];
      expect(String(url)).toBe("https://conn.mock.local/v1/images");
      expect((init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${secret}`);
      expect(init?.method).toBe("GET");

      fetchSpy.mockResolvedValueOnce(new Response("unauthorized", { status: 401 }));
      const authResult = await testApiConfigConnection(connectionId);
      expect(authResult).toMatchObject({
        ok: false,
        reachable: true,
        httpStatus: 401,
      });
      expect(authResult.message).toContain("鉴权失败");
      expect(JSON.stringify(authResult)).not.toContain(secret);

      fetchSpy.mockResolvedValueOnce(new Response("not found", { status: 404 }));
      const notFound = await testApiConfigConnection(connectionId);
      expect(notFound).toMatchObject({ ok: false, reachable: true, httpStatus: 404 });
      expect(notFound.message).toContain("核对接口地址");

      fetchSpy.mockResolvedValueOnce(new Response("missing prompt", { status: 400 }));
      const validationResponse = await testApiConfigConnection(connectionId);
      expect(validationResponse).toMatchObject({ ok: true, reachable: true, httpStatus: 400 });
      expect(validationResponse.message).toContain("不带业务参数");

      fetchSpy.mockRejectedValueOnce(new Error("getaddrinfo ENOTFOUND"));
      const network = await testApiConfigConnection(connectionId);
      expect(network).toMatchObject({ ok: false, reachable: false, httpStatus: 0 });
      expect(network.message).toContain("网络不可达");

      const empty = await saveApiConfig({
        ...baseInput,
        name: ctx.name("api_empty"),
        endpoint: "",
      });
      emptyEndpointId = empty.id;
      const beforeCalls = fetchSpy.mock.calls.length;
      const emptyResult = await testApiConfigConnection(emptyEndpointId);
      expect(emptyResult).toMatchObject({ ok: false, reachable: false, httpStatus: 0 });
      expect(emptyResult.message).toContain("接口地址为空");
      expect(fetchSpy.mock.calls.length).toBe(beforeCalls);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("WebSocket 渠道按握手探测并携带 Bearer 鉴权头", async () => {
    class FakeSocket {
      static last: FakeSocket | null = null;
      static mode: "open" | "error" = "open";
      url: string;
      init?: { headers?: Record<string, string> };
      binaryType = "";
      closed = false;
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: ((event: { code: number; reason: string }) => void) | null = null;

      constructor(url: string, init?: { headers?: Record<string, string> }) {
        this.url = url;
        this.init = init;
        FakeSocket.last = this;
        setTimeout(() => {
          if (FakeSocket.mode === "open") this.onopen?.();
          else this.onerror?.();
        }, 0);
      }

      close() {
        this.closed = true;
      }
    }

    const secret = "sk-secret-ws-test";
    const saved = await saveApiConfig({
      ...baseInput,
      name: ctx.name("api_ws"),
      provider: ctx.name("ws_provider"),
      scene: "tts_generate",
      endpoint: "wss://conn.mock.local/api-ws/v1/inference",
      api_key: secret,
    });
    wsEndpointId = saved.id;

    vi.stubGlobal("WebSocket", FakeSocket);
    try {
      const okResult = await testApiConfigConnection(wsEndpointId);
      expect(okResult).toMatchObject({ ok: true, reachable: true, httpStatus: 101 });
      expect(okResult.message).toContain("握手");
      expect(JSON.stringify(okResult)).not.toContain(secret);
      expect(FakeSocket.last?.url).toBe("wss://conn.mock.local/api-ws/v1/inference");
      expect(FakeSocket.last?.init?.headers?.Authorization).toBe(`Bearer ${secret}`);

      FakeSocket.mode = "error";
      const failResult = await testApiConfigConnection(wsEndpointId);
      expect(failResult).toMatchObject({ ok: false, reachable: false, httpStatus: 0 });
      expect(JSON.stringify(failResult)).not.toContain(secret);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("同一厂商共用 Key 可一次同步到该厂商全部渠道", async () => {
    const vendor = ctx.name("vsku");
    const first = await saveApiConfig({
      ...baseInput,
      name: ctx.name("api_shared_1"),
      provider: vendor,
      scene: "image_generate",
      api_key: "sk-old-1",
    });
    const second = await saveApiConfig({
      ...baseInput,
      name: ctx.name("api_shared_2"),
      provider: vendor,
      scene: "copy_generate",
      endpoint: "https://api.example.com/v1/chat/completions",
      api_key: "sk-old-2",
    });
    try {
      const result = await updateVendorApiKey({ vendor, api_key: "sk-shared-new" });
      expect(result).toEqual({ vendor, providers: 1, updated: 2 });
      const rows = (await listApiConfigs()).filter((item) => item.provider === vendor);
      expect(rows).toHaveLength(2);
      expect(rows.every((item) => item.has_api_key && item.api_key !== "sk-shared-new")).toBe(true);
      expect(await resolveProviderApiKey(vendor)).toBe("sk-shared-new");

      await expect(updateVendorApiKey({ vendor, api_key: "  " })).rejects.toThrow("请填写 API Key");
      await expect(updateVendorApiKey({ vendor: "", api_key: "sk-x" })).rejects.toThrow("缺少厂商名称");
      await expect(
        updateVendorApiKey({ vendor: ctx.name("vsku_missing"), api_key: "sk-x" }),
      ).rejects.toMatchObject({ status: 404 });
    } finally {
      await deleteApiConfig(first.id);
      await deleteApiConfig(second.id);
      await db.delete(providerCredentials).where(eq(providerCredentials.provider, vendor));
    }
  });

  it("新建同服务商调用模型时继承共用 API Key，编辑留空时保留原 Key", async () => {
    const provider = ctx.name("shared_provider");
    const original = await saveApiConfig({
      ...baseInput,
      name: ctx.name("shared_source"),
      provider,
      api_key: "sk-provider-shared",
    });
    let inheritedId = 0;
    try {
      const inherited = await saveApiConfig({
        ...baseInput,
        name: ctx.name("shared_inherited"),
        provider,
        api_key: "",
      });
      inheritedId = inherited.id;
      const rows = (await listApiConfigs()).filter((item) => [original.id, inheritedId].includes(item.id));
      expect(rows.find((item) => item.id === inheritedId)?.has_api_key).toBe(true);
      expect((await loadSceneConfigs("image_generate")).find((item) => item.id === inheritedId)?.apiKey).toBe("sk-provider-shared");

      await saveApiConfig({
        ...baseInput,
        name: rows.find((item) => item.id === inheritedId)?.name ?? "inherited",
        provider,
        api_key: "",
      }, inheritedId);
      const refreshed = (await listApiConfigs()).find((item) => item.id === inheritedId);
      expect(refreshed?.has_api_key).toBe(true);
      expect((await loadSceneConfigs("image_generate")).find((item) => item.id === inheritedId)?.apiKey).toBe("sk-provider-shared");
    } finally {
      if (inheritedId) await deleteApiConfig(inheritedId);
      await deleteApiConfig(original.id);
      await db.delete(providerCredentials).where(eq(providerCredentials.provider, provider));
    }
  });

  it("厂商开放平台地址支持保存覆盖、列表回读与恢复内置默认", async () => {
    const vendor = ctx.name("vendor_url");
    vendorUrlKeys.push(vendor);
    expect((await listVendorOpenUrls()).vendor_urls[vendor]).toBeUndefined();

    await expect(
      updateVendorOpenUrl({ vendor, open_url: "ftp://open.example.com" }),
    ).rejects.toThrow("开放平台地址格式不正确");
    await expect(
      updateVendorOpenUrl({ vendor: "", open_url: "https://open.example.com" }),
    ).rejects.toThrow("缺少厂商名称");

    const saved = await updateVendorOpenUrl({
      vendor,
      open_url: "https://open.example.com/docs",
    });
    expect(saved).toEqual({
      vendor,
      open_url: "https://open.example.com/docs",
      overridden: true,
    });
    expect((await listVendorOpenUrls()).vendor_urls[vendor]).toBe(
      "https://open.example.com/docs",
    );

    // 更新为新的地址
    await updateVendorOpenUrl({ vendor, open_url: "https://open.example.com/v2" });
    expect((await listVendorOpenUrls()).vendor_urls[vendor]).toBe(
      "https://open.example.com/v2",
    );

    // 传空地址即删除覆盖，恢复内置默认
    const cleared = await updateVendorOpenUrl({ vendor, open_url: "   " });
    expect(cleared).toEqual({ vendor, open_url: "", overridden: false });
    expect((await listVendorOpenUrls()).vendor_urls[vendor]).toBeUndefined();
  });

  it("优先级调整校验范围并持久化到配置", async () => {
    const saved = await saveApiConfig({
      ...baseInput,
      name: ctx.name("api_priority"),
      priority: 5,
    });
    const id = saved.id;
    try {
      const updated = await updateApiConfigPriority(id, 15);
      expect(updated).toEqual({ id, priority: 15 });
      const row = (await listApiConfigs()).find((item) => item.id === id);
      expect(row?.priority).toBe(15);

      await expect(updateApiConfigPriority(id, -100001)).rejects.toThrow(/优先级/);
      await expect(updateApiConfigPriority(id, 100001)).rejects.toThrow(/优先级/);
      await expect(updateApiConfigPriority(id, "abc")).rejects.toThrow(/优先级/);
      await expect(updateApiConfigPriority(2_000_000_000, 1)).rejects.toMatchObject({
        status: 404,
      });
    } finally {
      await deleteApiConfig(id);
    }
  });
});
