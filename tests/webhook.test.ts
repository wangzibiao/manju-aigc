import { createServer, type IncomingHttpHeaders } from "node:http";

import { eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { webhookDeliveries, webhookEndpoints } from "@/server/db/schema";
import {
  assertWebhookSecret,
  createWebhookEndpoint,
  dispatchWebhookEvent,
  listWebhookEndpoints,
  updateWebhookEndpoint,
  webhookSignature,
} from "@/server/open-api";

import { TestContext } from "./helpers";

const SECRET = "test-webhook-secret-0123456789";

type Received = { path: string; body: string; headers: IncomingHttpHeaders };

type Receiver = {
  baseUrl: string;
  received: Received[];
  legacyHits: () => number;
  close: () => Promise<void>;
};

function startReceiver(): Promise<Receiver> {
  return new Promise((resolve) => {
    const received: Received[] = [];
    let legacy = 0;

    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const path = req.url ?? "/";
        if (path === "/legacy") legacy += 1;
        received.push({ path, body, headers: req.headers });
        const status = path === "/fail" ? 500 : 200;
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: status === 200 }));
      });
    });

    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        received,
        legacyHits: () => legacy,
        close: () =>
          new Promise<void>((done, fail) => {
            server.close((error) => (error ? fail(error) : done()));
          }),
      });
    });
  });
}

const ctx = new TestContext();
let receiver: Receiver;
let pausedEndpointIds: number[] = [];

beforeAll(async () => {
  receiver = await startReceiver();
}, 30_000);

afterEach(async () => {
  if (pausedEndpointIds.length) {
    await db
      .update(webhookEndpoints)
      .set({ status: "active" })
      .where(inArray(webhookEndpoints.id, pausedEndpointIds));
    pausedEndpointIds = [];
  }
});

afterAll(async () => {
  await ctx.cleanup();
  await receiver.close();
});

/** 暂停其它真实端点，避免测试事件投递到外部地址。 */
async function pauseOtherEndpoints(keepIds: number[]): Promise<void> {
  const rows = await db
    .select({ id: webhookEndpoints.id })
    .from(webhookEndpoints)
    .where(eq(webhookEndpoints.status, "active"));
  pausedEndpointIds = rows.map((row) => row.id).filter((id) => !keepIds.includes(id));
  if (pausedEndpointIds.length) {
    await db
      .update(webhookEndpoints)
      .set({ status: "disabled" })
      .where(inArray(webhookEndpoints.id, pausedEndpointIds));
  }
}

describe("Webhook 签名、重试与旧端点跳过", () => {
  it("密钥长度校验：过短直接拒绝", async () => {
    expect(() => assertWebhookSecret("short-secret")).toThrow("至少 16 位");
    await expect(
      createWebhookEndpoint({
        name: ctx.name("bad"),
        url: `${receiver.baseUrl}/ok`,
        secret: "short-secret",
        events: ["order.paid"],
        createdBy: "test",
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("按事件投递：成功端点收到正确签名，失败端点重试一次，旧端点跳过", async () => {
    const okEndpoint = await ctx.createWebhookEndpoint({
      url: `${receiver.baseUrl}/ok`,
      secret: SECRET,
      events: ["order.paid"],
    });
    const failEndpoint = await ctx.createWebhookEndpoint({
      url: `${receiver.baseUrl}/fail`,
      secret: SECRET,
      events: ["order.paid"],
    });
    const legacyEndpoint = await ctx.createWebhookEndpoint({
      url: `${receiver.baseUrl}/legacy`,
      secret: "",
      events: ["order.paid"],
    });

    await pauseOtherEndpoints([okEndpoint.id, failEndpoint.id, legacyEndpoint.id]);

    await dispatchWebhookEvent("order.paid", { order_no: "TEST-ORDER-1", points: 100 });

    const okCalls = receiver.received.filter((item) => item.path === "/ok");
    expect(okCalls).toHaveLength(1);
    expect(okCalls[0].headers["x-manju-event"]).toBe("order.paid");
    expect(okCalls[0].headers["x-manju-signature"]).toBe(
      `sha256=${webhookSignature(SECRET, okCalls[0].body)}`,
    );
    const payload = JSON.parse(okCalls[0].body) as {
      event: string;
      timestamp: string;
      data: { order_no: string };
    };
    expect(payload.event).toBe("order.paid");
    expect(payload.data.order_no).toBe("TEST-ORDER-1");
    expect(Date.parse(payload.timestamp)).not.toBeNaN();

    expect(receiver.received.filter((item) => item.path === "/fail")).toHaveLength(2);
    expect(receiver.legacyHits()).toBe(0);

    const deliveries = await db
      .select()
      .from(webhookDeliveries)
      .where(inArray(webhookDeliveries.endpointId, [okEndpoint.id, failEndpoint.id, legacyEndpoint.id]));
    const byEndpoint = new Map(deliveries.map((row) => [row.endpointId, row]));

    const okDelivery = byEndpoint.get(okEndpoint.id);
    expect(okDelivery).toMatchObject({
      status: "success",
      attempts: 1,
      responseStatus: 200,
      message: "ok",
    });

    const failDelivery = byEndpoint.get(failEndpoint.id);
    expect(failDelivery).toMatchObject({
      status: "failed",
      attempts: 2,
      responseStatus: 500,
      message: "HTTP 500",
    });

    const legacyDelivery = byEndpoint.get(legacyEndpoint.id);
    expect(legacyDelivery).toMatchObject({
      status: "failed",
      attempts: 0,
      responseStatus: 0,
      message: "未配置有效签名密钥，已跳过投递",
    });

    const endpoints = await listWebhookEndpoints();
    const okItem = endpoints.find((item) => item.id === okEndpoint.id);
    const legacyItem = endpoints.find((item) => item.id === legacyEndpoint.id);
    expect(okItem?.hasSecret).toBe(true);
    expect(legacyItem?.hasSecret).toBe(false);
    expect(legacyItem?.failureCount).toBe(1);
  }, 60_000);

  it("更新密钥时同样强制最小长度", async () => {
    const endpoint = await ctx.createWebhookEndpoint({
      url: `${receiver.baseUrl}/ok`,
      secret: SECRET,
      events: ["work.shared"],
    });

    await expect(updateWebhookEndpoint(endpoint.id, { secret: "too-short" })).rejects.toMatchObject({
      status: 400,
    });

    const updated = await updateWebhookEndpoint(endpoint.id, { secret: `${SECRET}-rotated` });
    expect(updated.hasSecret).toBe(true);
  });
});
