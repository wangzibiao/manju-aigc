import { desc, eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as ecomPlanPost } from "@/app/api/front/generation/ecom-plan/route";
import { POST as productAnalysisPost } from "@/app/api/front/generation/product-analysis/route";
import { POST as refinePost } from "@/app/api/front/reverse/refine/route";
import { POST as reverseUploadPost } from "@/app/api/front/reverse/upload/route";
import { POST as reverseUrlPost } from "@/app/api/front/reverse/url/route";
import type { EcomPlanResponse } from "@/lib/ecommerce-visual";
import {
  loadFrontBillingPoints,
  resolveReverseBilling,
  resolveToolBilling,
} from "@/server/billing-points";
import { db } from "@/server/db";
import { pointLogs, reverseTasks } from "@/server/db/schema";
import { deleteStoredMedia } from "@/server/storage";
import {
  adjustUserPoints,
  findUserById,
  issueUserSession,
  listPointLogs,
} from "@/server/user-store";

import { TestContext } from "./helpers";

const mockState = vi.hoisted(() => ({
  mode: "fallback" as "fallback" | "reverse" | "error" | "product" | "ecom",
  reverseData: {
    title: "测试脚本标题",
    summary: "测试脚本摘要",
    selling_points: ["卖点一", "卖点二"],
    sections: [{ heading: "开场", content: "三秒抓眼球" }],
    camera: "中景",
    style: "真实自然",
    prompt: "a test product prompt",
    negative_prompt: "低清晰度",
  },
  productData: {
    summary: "316 不锈钢保温杯",
    features: ["24 小时保温", "316 不锈钢内胆"],
    audience: "通勤白领",
    scenes: ["办公室", "通勤路上"],
    description: "316 不锈钢保温杯，主打通勤场景保温与便携。",
  },
  ecomData: {
    product_name: "智能保温杯",
    driving_force: "以通勤保温场景为主",
    style_lock: { composition: "商品居中，顶部留白", negative_constraints: "不要文字" },
    cards: [
      {
        role: "KV1",
        title: "商品识别",
        image_prompt:
          "Studio shot of a stainless steel tumbler on a warm beige background, soft light, clean composition",
        negative_prompt: "logo, extra cup, text",
      },
    ],
  },
}));

vi.mock("@/server/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/ai")>();
  return {
    ...actual,
    optionalScene: vi.fn(
      async (scene: string, run: (config: Record<string, unknown>) => Promise<unknown>) => {
        if (scene !== "copy_generate") return null;
        if (mockState.mode === "fallback") return null;
        if (mockState.mode === "error") throw new Error("模拟上游失败");
        if (mockState.mode === "reverse") return run({});
        if (mockState.mode === "product") {
          return {
            raw: JSON.stringify(mockState.productData),
            data: mockState.productData,
          };
        }
        return {
          raw: JSON.stringify(mockState.ecomData),
          data: mockState.ecomData,
        };
      },
    ),
    generateReverseCopy: vi.fn(async () => ({
      raw: JSON.stringify(mockState.reverseData),
      data: mockState.reverseData,
    })),
    analyzeImageWithVision: vi.fn(),
  };
});

const ctx = new TestContext();
const storedUrls: string[] = [];
const previousLegacy = process.env.SCENARIO_LEGACY_OPERATIONS;
const previousBaseUrl = process.env.PUBLIC_BASE_URL;
let png: Buffer;

type Actor = { userId: number; token: string };

async function createActor(label: string, topupPoints = 5000): Promise<Actor> {
  const user = await ctx.createUser(label);
  if (topupPoints > 0) {
    await adjustUserPoints({
      userId: user.id,
      points: topupPoints,
      scene: "test_topup",
      remark: "工具计费测试预置点数",
    });
  }
  const token = await issueUserSession(user.id);
  return { userId: user.id, token };
}

async function balanceOf(userId: number): Promise<number> {
  const row = await findUserById(userId);
  return row?.points ?? 0;
}

function jsonRequest(path: string, token: string, body: unknown): Request {
  return new Request(`http://local${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-user-token": token },
    body: JSON.stringify(body),
  });
}

function formRequest(path: string, token: string, form: FormData): Request {
  return new Request(`http://local${path}`, {
    method: "POST",
    headers: { "x-user-token": token },
    body: form,
  });
}

function filePart(buffer: Buffer): BlobPart {
  const bytes = new Uint8Array(buffer.byteLength);
  bytes.set(buffer);
  return bytes as BlobPart;
}

async function createTaskRow(userId: number): Promise<number> {
  const [row] = await db
    .insert(reverseTasks)
    .values({
      userId,
      platform: "douyin",
      mediaType: "video",
      sourceType: "url",
      sourceUrl: "https://example.test/source-video",
      operation: "video_script_reverse",
      prompt: "原始提示词",
      negativePrompt: "原始负向词",
      analysis: { 核心主题: "原始主题" },
      status: "success",
      updateTime: new Date(),
    })
    .returning();
  if (!row) throw new Error("创建解析任务失败");
  return row.id;
}

function ecomForm(): FormData {
  const form = new FormData();
  form.append("platform", "douyin_shop");
  form.append("scope", "main");
  form.append("limit", "1");
  form.append("product_name", "316 不锈钢保温杯");
  form.append("requirement", "主图干净有质感");
  return form;
}

function analysisForm(text: string): FormData {
  const form = new FormData();
  form.append("text", text);
  return form;
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T04:00:00Z"));
  delete process.env.SCENARIO_LEGACY_OPERATIONS;
  process.env.PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL || "http://127.0.0.1:3000";
  png = await sharp({
    create: { width: 4, height: 3, channels: 3, background: { r: 40, g: 120, b: 200 } },
  })
    .png()
    .toBuffer();
}, 60_000);

afterAll(async () => {
  vi.useRealTimers();
  for (const url of storedUrls) await deleteStoredMedia(url).catch(() => undefined);
  if (previousLegacy === undefined) {
    delete process.env.SCENARIO_LEGACY_OPERATIONS;
  } else {
    process.env.SCENARIO_LEGACY_OPERATIONS = previousLegacy;
  }
  if (previousBaseUrl === undefined) {
    delete process.env.PUBLIC_BASE_URL;
  } else {
    process.env.PUBLIC_BASE_URL = previousBaseUrl;
  }
  await ctx.cleanup();
}, 60_000);

beforeEach(() => {
  mockState.mode = "fallback";
});

describe("反推入口自动扣点与退款", () => {
  it("反推别名操作按 manifest 工具扣点，并回填解析任务关联", async () => {
    const billing = await resolveReverseBilling("talking_video_reverse");
    expect(billing?.points).toBeGreaterThan(0);
    const costs = await loadFrontBillingPoints();
    expect(costs.talking_video_reverse).toBe(billing?.points);

    const actor = await createActor("reverse_ok");
    const before = await balanceOf(actor.userId);
    mockState.mode = "reverse";

    const response = await reverseUrlPost(
      jsonRequest("/api/front/reverse/url", actor.token, {
        operation: "talking_video_reverse",
        content: "这是一段口播视频的测试素材，介绍保温杯的卖点。",
        platform: "douyin",
        media_type: "video",
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { task_id: number; status: string } };
    expect(body.data.status).toBe("success");

    expect(await balanceOf(actor.userId)).toBe(before - (billing?.points ?? 0));
    const logs = await db
      .select()
      .from(pointLogs)
      .where(eq(pointLogs.userId, actor.userId))
      .orderBy(desc(pointLogs.id));
    const charge = logs.find((log) => log.entryType === "charge");
    expect(charge).toMatchObject({
      scene: `ai:${billing?.tool}`,
      points: -(billing?.points ?? 0),
      refType: "reverse_task",
      refId: String(body.data.task_id),
      balance: before - (billing?.points ?? 0),
    });
    expect(logs.some((log) => log.entryType === "refund")).toBe(false);
  });

  it("反推失败退回预扣点数，并生成可筛选的退款流水", async () => {
    const billing = await resolveReverseBilling("video_script_reverse");
    expect(billing?.points).toBeGreaterThan(0);
    const actor = await createActor("reverse_fail");
    const before = await balanceOf(actor.userId);
    mockState.mode = "error";

    const response = await reverseUrlPost(
      jsonRequest("/api/front/reverse/url", actor.token, {
        operation: "video_script_reverse",
        content: "上游失败时的素材内容",
        media_type: "video",
      }),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { message: string };
    expect(body.message).toContain("模拟上游失败");

    expect(await balanceOf(actor.userId)).toBe(before);
    const logs = await db
      .select()
      .from(pointLogs)
      .where(eq(pointLogs.userId, actor.userId))
      .orderBy(desc(pointLogs.id));
    const charge = logs.find((log) => log.entryType === "charge");
    const refund = logs.find((log) => log.entryType === "refund");
    expect(charge).toMatchObject({ scene: `ai:${billing?.tool}`, points: -(billing?.points ?? 0) });
    expect(refund).toMatchObject({
      scene: `ai_refund:${billing?.tool}`,
      points: billing?.points,
      balance: before,
    });
    expect(refund?.scene.includes("refund")).toBe(true);
    expect(refund?.remark).toContain("退回");

    const refundList = await listPointLogs(actor.userId, "refund", 1, 20);
    expect(refundList.total).toBe(1);
  });

  it("余额不足返回 402 且不写流水、不生成解析记录", async () => {
    const actor = await createActor("reverse_empty", 0);
    mockState.mode = "fallback";

    const response = await reverseUrlPost(
      jsonRequest("/api/front/reverse/url", actor.token, {
        operation: "video_script_reverse",
        content: "余额不足的素材内容",
      }),
    );
    expect(response.status).toBe(402);
    const body = (await response.json()) as { message: string };
    expect(body.message).toContain("点数余额不足");

    const logs = await db.select().from(pointLogs).where(eq(pointLogs.userId, actor.userId));
    expect(logs).toHaveLength(0);
    const tasks = await db
      .select()
      .from(reverseTasks)
      .where(eq(reverseTasks.userId, actor.userId));
    expect(tasks).toHaveLength(0);
  });

  it("上传解析成功后扣点，媒体文件可清理", async () => {
    const billing = await resolveReverseBilling("image_prompt");
    expect(billing?.points).toBeGreaterThan(0);
    const actor = await createActor("reverse_upload");
    const before = await balanceOf(actor.userId);
    mockState.mode = "fallback";

    const form = new FormData();
    form.append("file", new File([filePart(png)], "reverse-billing.png", { type: "image/png" }));
    form.append("operation", "image_prompt");
    form.append("media_type", "image");
    form.append("content", "图片反推测试");

    const response = await reverseUploadPost(
      formRequest("/api/front/reverse/upload", actor.token, form),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { task_id: number; media?: { stored: boolean; url: string } };
    };
    if (body.data.media?.stored) storedUrls.push(body.data.media.url);
    expect(body.data.media?.stored).toBe(true);

    expect(await balanceOf(actor.userId)).toBe(before - (billing?.points ?? 0));
    const charge = (
      await db
        .select()
        .from(pointLogs)
        .where(eq(pointLogs.userId, actor.userId))
        .orderBy(desc(pointLogs.id))
    ).find((log) => log.entryType === "charge");
    expect(charge).toMatchObject({
      scene: `ai:${billing?.tool}`,
      points: -(billing?.points ?? 0),
      refType: "reverse_task",
      refId: String(body.data.task_id),
    });
  });
});

describe("提示词优化入口", () => {
  it("优化成功按 refine 规则扣点并更新解析记录", async () => {
    const billing = await resolveToolBilling("refine", { remark: "提示词优化" });
    expect(billing?.points).toBeGreaterThan(0);
    const actor = await createActor("refine_ok");
    const taskId = await createTaskRow(actor.userId);
    const before = await balanceOf(actor.userId);

    const response = await refinePost(
      jsonRequest("/api/front/reverse/refine", actor.token, {
        task_id: taskId,
        prompt: "优化后的提示词",
        negative_prompt: "低清晰度",
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { task_id: number; prompt: string } };
    expect(body.data.task_id).toBe(taskId);
    expect(body.data.prompt).toBe("优化后的提示词");

    expect(await balanceOf(actor.userId)).toBe(before - (billing?.points ?? 0));
    const charge = (
      await db
        .select()
        .from(pointLogs)
        .where(eq(pointLogs.userId, actor.userId))
        .orderBy(desc(pointLogs.id))
    ).find((log) => log.entryType === "charge");
    expect(charge).toMatchObject({
      scene: "ai:copy_generate",
      points: -(billing?.points ?? 0),
      refType: "reverse_task",
      refId: String(taskId),
    });
  });

  it("不存在的记录与越权记录均不扣点", async () => {
    const actor = await createActor("refine_missing", 0);
    const invalid = await refinePost(
      jsonRequest("/api/front/reverse/refine", actor.token, {
        task_id: 999_999_999,
        prompt: "不应扣点",
      }),
    );
    expect(invalid.status).toBe(400);
    const logs = await db.select().from(pointLogs).where(eq(pointLogs.userId, actor.userId));
    expect(logs).toHaveLength(0);

    const owner = await createActor("refine_owner");
    const stranger = await createActor("refine_stranger");
    const taskId = await createTaskRow(owner.userId);
    const before = await balanceOf(stranger.userId);
    const forbidden = await refinePost(
      jsonRequest("/api/front/reverse/refine", stranger.token, {
        task_id: taskId,
        prompt: "越权优化",
      }),
    );
    expect(forbidden.status).toBe(400);
    expect(await balanceOf(stranger.userId)).toBe(before);
    const strangerLogs = await db
      .select()
      .from(pointLogs)
      .where(eq(pointLogs.userId, stranger.userId))
      .orderBy(desc(pointLogs.id));
    expect(strangerLogs.some((log) => log.entryType === "charge")).toBe(false);
  });
});

describe("电商视觉方案与商品分析入口", () => {
  it("方案 Skill 生成成功扣点并返回计费结果", async () => {
    const billing = await resolveToolBilling("ecom_plan", { remark: "电商视觉方案 · 生成方案" });
    expect(billing?.points).toBeGreaterThan(0);
    const actor = await createActor("ecom_skill");
    const before = await balanceOf(actor.userId);
    mockState.mode = "ecom";

    const response = await ecomPlanPost(
      formRequest("/api/front/generation/ecom-plan", actor.token, ecomForm()),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: EcomPlanResponse };
    expect(body.data.plan.mode).toBe("skill");
    expect(body.data.billing).toEqual({
      tool: "copy_generate",
      points: billing?.points,
      refunded: false,
    });

    expect(await balanceOf(actor.userId)).toBe(before - (billing?.points ?? 0));
    const charge = (
      await db
        .select()
        .from(pointLogs)
        .where(eq(pointLogs.userId, actor.userId))
        .orderBy(desc(pointLogs.id))
    ).find((log) => log.entryType === "charge");
    expect(charge).toMatchObject({
      scene: "ai:copy_generate",
      points: -(billing?.points ?? 0),
      refType: "ecom_plan",
      refId: "skill",
    });
  });

  it("文案模型不可用回退模板时自动退回点数", async () => {
    const billing = await resolveToolBilling("ecom_plan", { remark: "电商视觉方案 · 生成方案" });
    const actor = await createActor("ecom_fallback");
    const before = await balanceOf(actor.userId);
    mockState.mode = "fallback";

    const response = await ecomPlanPost(
      formRequest("/api/front/generation/ecom-plan", actor.token, ecomForm()),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: EcomPlanResponse };
    expect(body.data.plan.mode).toBe("fallback");
    expect(body.data.billing).toEqual({
      tool: "copy_generate",
      points: billing?.points,
      refunded: true,
    });

    expect(await balanceOf(actor.userId)).toBe(before);
    const logs = await db
      .select()
      .from(pointLogs)
      .where(eq(pointLogs.userId, actor.userId))
      .orderBy(desc(pointLogs.id));
    expect(logs.find((log) => log.entryType === "charge")).toBeTruthy();
    expect(logs.find((log) => log.entryType === "refund")).toMatchObject({
      scene: "ai_refund:copy_generate",
      points: billing?.points,
      balance: before,
      refType: "ecom_plan",
      refId: "fallback",
    });
    const refundList = await listPointLogs(actor.userId, "refund", 1, 20);
    expect(refundList.total).toBe(1);
  });

  it("方案生成上游报错同样回退模板并退款", async () => {
    const actor = await createActor("ecom_error");
    const before = await balanceOf(actor.userId);
    mockState.mode = "error";

    const response = await ecomPlanPost(
      formRequest("/api/front/generation/ecom-plan", actor.token, ecomForm()),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: EcomPlanResponse };
    expect(body.data.plan.mode).toBe("fallback");
    expect(body.data.plan.notice).toContain("模拟上游失败");
    expect(body.data.billing?.refunded).toBe(true);
    expect(await balanceOf(actor.userId)).toBe(before);
  });

  it("缺少商品信息时不扣点，余额不足返回 402", async () => {
    const actor = await createActor("ecom_guard");
    const emptyForm = new FormData();
    emptyForm.append("platform", "douyin_shop");
    const invalid = await ecomPlanPost(
      formRequest("/api/front/generation/ecom-plan", actor.token, emptyForm),
    );
    expect(invalid.status).toBe(400);
    expect(await balanceOf(actor.userId)).toBe(5000);

    const poor = await createActor("ecom_poor", 0);
    mockState.mode = "ecom";
    const poorResponse = await ecomPlanPost(
      formRequest("/api/front/generation/ecom-plan", poor.token, ecomForm()),
    );
    expect(poorResponse.status).toBe(402);
    const poorLogs = await db.select().from(pointLogs).where(eq(pointLogs.userId, poor.userId));
    expect(poorLogs).toHaveLength(0);
  });

  it("商品分析成功扣点，失败自动退回", async () => {
    const billing = await resolveToolBilling("product_analysis", { remark: "商品信息分析" });
    expect(billing?.points).toBeGreaterThan(0);
    const actor = await createActor("analysis");
    const before = await balanceOf(actor.userId);
    mockState.mode = "product";

    const ok = await productAnalysisPost(
      formRequest(
        "/api/front/generation/product-analysis",
        actor.token,
        analysisForm("316 不锈钢保温杯 500ml 通勤"),
      ),
    );
    expect(ok.status).toBe(200);
    const okBody = (await ok.json()) as { data: { description: string; features: string[] } };
    expect(okBody.data.description).toContain("316 不锈钢保温杯");
    expect(okBody.data.features).toContain("24 小时保温");
    expect(await balanceOf(actor.userId)).toBe(before - (billing?.points ?? 0));

    const charge = (
      await db
        .select()
        .from(pointLogs)
        .where(eq(pointLogs.userId, actor.userId))
        .orderBy(desc(pointLogs.id))
    ).find((log) => log.entryType === "charge");
    expect(charge).toMatchObject({
      scene: "ai:copy_generate",
      points: -(billing?.points ?? 0),
      refType: "product_analysis",
      refId: "ok",
    });

    const failActor = await createActor("analysis_fail");
    const failBefore = await balanceOf(failActor.userId);
    mockState.mode = "fallback";
    const failed = await productAnalysisPost(
      formRequest(
        "/api/front/generation/product-analysis",
        failActor.token,
        analysisForm("没有启用文案接口的商品描述"),
      ),
    );
    expect(failed.status).toBe(400);
    const failedBody = (await failed.json()) as { message: string };
    expect(failedBody.message).toContain("后台未启用文案生成接口");
    expect(await balanceOf(failActor.userId)).toBe(failBefore);
    const failLogs = await db
      .select()
      .from(pointLogs)
      .where(eq(pointLogs.userId, failActor.userId))
      .orderBy(desc(pointLogs.id));
    expect(failLogs.find((log) => log.entryType === "refund")).toMatchObject({
      scene: "ai_refund:copy_generate",
      points: billing?.points,
      balance: failBefore,
    });
    const refundList = await listPointLogs(failActor.userId, "refund", 1, 20);
    expect(refundList.total).toBe(1);
  });

  it("商品分析缺少输入不扣点，余额不足返回 402", async () => {
    const actor = await createActor("analysis_guard");
    const invalid = await productAnalysisPost(
      formRequest(
        "/api/front/generation/product-analysis",
        actor.token,
        analysisForm("   "),
      ),
    );
    expect(invalid.status).toBe(400);
    expect(await balanceOf(actor.userId)).toBe(5000);

    const poor = await createActor("analysis_poor", 0);
    mockState.mode = "product";
    const poorResponse = await productAnalysisPost(
      formRequest(
        "/api/front/generation/product-analysis",
        poor.token,
        analysisForm("余额不足时的商品描述"),
      ),
    );
    expect(poorResponse.status).toBe(402);
    const poorLogs = await db.select().from(pointLogs).where(eq(pointLogs.userId, poor.userId));
    expect(poorLogs).toHaveLength(0);
  });
});
