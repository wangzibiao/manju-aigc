import { randomBytes } from "node:crypto";

import { recordEvent } from "@/server/analytics";
import { db, projects, reviewRecords, workShares } from "@/server/db";
import { getSessionUser, unauthorized } from "@/server/auth";
import { dispatchWebhookEvent } from "@/server/open-api";

export const dynamic = "force-dynamic";

type ShareAsset = { url: string; type?: string };

function ok<T>(data: T): Response {
  return Response.json({ code: 0, message: "ok", data });
}

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

function cleanString(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function normalizeAssets(value: unknown): ShareAsset[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const assets: ShareAsset[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const url = cleanString(record.url, 1000);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    assets.push({
      url,
      type: typeof record.type === "string" ? record.type.slice(0, 16) : undefined,
    });
    if (assets.length >= 20) break;
  }
  return assets;
}

export async function POST(request: Request) {
  const user = await getSessionUser(request);
  if (!user) return unauthorized();

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  const generationId = Number(body.generationId);
  if (!Number.isFinite(generationId) || generationId <= 0) return fail("缺少生成记录 ID");

  const assets = normalizeAssets(body.assets);
  if (!assets.length) return fail("作品暂无可分享的素材");

  const type = body.type === "image" ? "image" : "video";
  const title = cleanString(body.title, 100) || "AI 生成作品";
  const description = cleanString(body.description, 500);
  const prompt = cleanString(body.prompt, 2000);
  const coverUrl = cleanString(body.coverUrl, 1000) || assets[0].url;

  const [project] = await db
    .insert(projects)
    .values({
      externalUserId: String(user.id),
      type: "generation",
      title,
      coverUrl,
      status: "public",
      meta: {
        source: "generation_share",
        generationId,
        description,
        prompt,
        type,
        assets,
        author: user.nickname || user.username,
      },
    })
    .returning();

  if (!project) return fail("分享创建失败，请稍后重试", 500);

  const token = randomBytes(16).toString("hex");
  const [share] = await db
    .insert(workShares)
    .values({
      externalUserId: String(user.id),
      projectId: project.id,
      token,
      title,
      coverUrl,
      status: "public",
    })
    .returning();

  if (!share) return fail("分享创建失败，请稍后重试", 500);

  // 分享即时公开，同时进入人工审核队列；驳回后由审核侧下架。
  await db.insert(reviewRecords).values({
    targetType: "share",
    targetId: share.id,
    status: "pending",
  });

  await recordEvent({
    eventName: "work_share",
    externalUserId: String(user.id),
    agentId: user.agent_id > 0 ? String(user.agent_id) : "",
    projectId: project.id,
    page: "/console",
    source: "server",
    props: { shareId: share.id, type },
  });
  await dispatchWebhookEvent("work.shared", {
    shareId: share.id,
    projectId: project.id,
    externalUserId: String(user.id),
    agentId: user.agent_id,
    type,
    title,
  });

  return ok({ token: share.token, url: `/share/${share.token}`, status: share.status });
}
