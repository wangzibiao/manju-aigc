import { and, count, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";

import { POST as playgroundRoute } from "@/app/api/admin/skills/[id]/test/route";
import { loginAdmin } from "@/server/admin-auth";
import type { SceneConfig } from "@/server/ai";
import { db } from "@/server/db";
import { aiTasks, auditLogs, pointLogs, runs } from "@/server/db/schema";
import { runSkillPlayground } from "@/server/skills/playground";
import {
  createSkill,
  createSkillDraft,
  publishSkillVersion,
  updateSkillDraft,
} from "@/server/skills/versioning";

import { TestContext, adminRequest } from "./helpers";

const aiState = vi.hoisted(() => ({ output: '{"title":"默认输出"}' }));

vi.mock("@/server/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/ai")>();
  return {
    ...actual,
    optionalScene: async (_scene: string, run: (config: SceneConfig) => Promise<string>) =>
      run({ id: 0 } as SceneConfig),
    chatCompletion: async () => aiState.output,
  };
});

const ctx = new TestContext();
const adminId = "zz_test_admin";
const trackedIds: number[] = [];

afterAll(async () => {
  if (trackedIds.length) {
    await db.delete(auditLogs).where(
      and(
        eq(auditLogs.action, "skill.playground"),
        inArray(auditLogs.targetId, trackedIds.map(String)),
      ),
    );
  }
  await ctx.cleanup();
});

async function tableCounts() {
  const [runsRow] = await db.select({ value: count() }).from(runs);
  const [pointsRow] = await db.select({ value: count() }).from(pointLogs);
  const [tasksRow] = await db.select({ value: count() }).from(aiTasks);
  return {
    runs: Number(runsRow?.value ?? 0),
    points: Number(pointsRow?.value ?? 0),
    tasks: Number(tasksRow?.value ?? 0),
  };
}

async function seedSyncSkill(label: string) {
  const created = await createSkill({
    slug: ctx.name(label),
    name: `沙箱技能 ${ctx.suffix}`,
    category: "copy",
    createdBy: adminId,
    content: {
      executorType: "atomic",
      systemPrompt: "你是电商文案助手",
      userPromptTemplate: "为 {{productName}} 写一条标题",
      inputSchema: {
        type: "object",
        properties: { productName: { type: "string" } },
        required: ["productName"],
      },
      outputSchema: { type: "object", properties: { title: { type: "string" } } },
      billingKey: "copy_generate",
    },
  });
  ctx.trackSkillId(created.skill.id);
  trackedIds.push(created.skill.id);
  await publishSkillVersion(created.skill.id, 1, adminId);
  return created;
}

describe("Playground 沙箱", () => {
  it("同步 Skill 直接执行并解析输出，不创建运行与点数流水", async () => {
    aiState.output = '{"title":"拿铁新体验"}';
    const created = await seedSyncSkill("playground_sync");
    const before = await tableCounts();

    const result = await runSkillPlayground({
      skillId: created.skill.id,
      version: 1,
      inputs: { productName: "拿铁" },
      adminId,
    });

    expect(result.mode).toBe("executed");
    expect(result.output).toEqual({ title: "拿铁新体验" });
    expect(result.userPrompt).toContain("拿铁");
    expect(result.version).toMatchObject({ version: 1, status: "published" });
    expect(result.durationMs).toBeGreaterThanOrEqual(0);

    expect(await tableCounts()).toEqual(before);

    const audits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "skill.playground"),
          eq(auditLogs.targetId, String(created.skill.id)),
        ),
      );
    expect(audits.length).toBe(1);
  }, 60_000);

  it("草稿版本可直接试跑，未指定版本时回退到已发布版本", async () => {
    aiState.output = '{"title":"草稿输出"}';
    const created = await seedSyncSkill("playground_draft");
    const draft = await createSkillDraft(created.skill.id, { createdBy: adminId });
    await updateSkillDraft(draft.id, { userPromptTemplate: "草稿模板 {{productName}}" }, adminId);

    const draftRun = await runSkillPlayground({
      skillId: created.skill.id,
      version: draft.version,
      inputs: { productName: "美式" },
      adminId,
    });
    expect(draftRun.mode).toBe("executed");
    expect(draftRun.version).toMatchObject({ version: 2, status: "draft" });
    expect(draftRun.userPrompt).toContain("草稿模板");

    const activeRun = await runSkillPlayground({
      skillId: created.skill.id,
      inputs: { productName: "美式" },
      adminId,
    });
    expect(activeRun.version.version).toBe(1);
  }, 60_000);

  it("异步生成绑定的 Skill 只返回预览参数，不创建任务", async () => {
    const created = await createSkill({
      slug: ctx.name("playground_async"),
      name: `异步沙箱技能 ${ctx.suffix}`,
      category: "image",
      createdBy: adminId,
      content: {
        executorType: "atomic",
        systemPrompt: "你是绘图助手",
        userPromptTemplate: "绘制 {{productName}}",
        inputSchema: {
          type: "object",
          properties: {
            productName: { type: "string" },
            imageUrl: { type: "string" },
          },
          required: ["productName", "imageUrl"],
        },
        capabilityBindings: {
          image: {
            capability: "image.generate",
            options: { prompt: "画 {{productName}}", size: "1024x1024" },
            referenceUrls: ["{{imageUrl}}"],
          },
        },
        billingKey: "image_generate",
      },
    });
    ctx.trackSkillId(created.skill.id);
    trackedIds.push(created.skill.id);
    await publishSkillVersion(created.skill.id, 1, adminId);

    const before = await tableCounts();
    const result = await runSkillPlayground({
      skillId: created.skill.id,
      version: 1,
      inputs: { productName: "咖啡", imageUrl: "https://example.com/ref.png" },
      adminId,
    });

    expect(result.mode).toBe("preview");
    expect(result.output).toBeNull();
    expect(result.async).toMatchObject({
      type: "image",
      prompt: "绘制 咖啡",
      referenceUrls: ["https://example.com/ref.png"],
    });
    expect(result.async?.options).toMatchObject({ prompt: "画 咖啡", size: "1024x1024" });
    expect(await tableCounts()).toEqual(before);
  }, 60_000);

  it("输入不符合 Schema 时拒绝试跑", async () => {
    const created = await seedSyncSkill("playground_invalid");

    await expect(
      runSkillPlayground({ skillId: created.skill.id, version: 1, inputs: {}, adminId }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    await expect(
      runSkillPlayground({ skillId: created.skill.id, version: 99, inputs: {}, adminId }),
    ).rejects.toMatchObject({ code: "VERSION_NOT_FOUND", status: 404 });
  }, 60_000);

  it("试跑接口要求 content:edit 权限", async () => {
    aiState.output = '{"title":"接口输出"}';
    const created = await seedSyncSkill("playground_route");
    const editor = await ctx.createAdmin("editor");
    const { token } = await loginAdmin({ username: editor.username, password: editor.password });

    const response = await playgroundRoute(
      adminRequest(`/api/admin/skills/${created.skill.id}/test`, token, {
        method: "POST",
        body: { version: 1, inputs: { productName: "接口测试" } },
      }),
      { params: Promise.resolve({ id: String(created.skill.id) }) },
    );
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { data: { mode: string; output: unknown } };
    expect(payload.data.mode).toBe("executed");
    expect(payload.data.output).toEqual({ title: "接口输出" });

    const anonymous = await playgroundRoute(
      adminRequest(`/api/admin/skills/${created.skill.id}/test`, "bad-token", {
        method: "POST",
        body: { version: 1, inputs: { productName: "接口测试" } },
      }),
      { params: Promise.resolve({ id: String(created.skill.id) }) },
    );
    expect(anonymous.status).toBe(401);
  }, 60_000);
});
