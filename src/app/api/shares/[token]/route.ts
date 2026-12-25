import { eq, sql } from "drizzle-orm";

import { db, projects, workShares } from "@/server/db";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ token: string }> };

function ok<T>(data: T): Response {
  return Response.json({ code: 0, message: "ok", data });
}

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

export async function GET(_request: Request, { params }: Context) {
  const { token } = await params;
  if (!token || token.length > 64) return fail("分享不存在或已失效", 404);

  const share = (await db.select().from(workShares).where(eq(workShares.token, token)).limit(1))[0];
  if (!share) return fail("分享不存在或已失效", 404);

  if (share.status !== "public" && share.status !== "approved") {
    return ok({ status: share.status, token: share.token, title: share.title ?? "" });
  }

  await db
    .update(workShares)
    .set({ viewCount: sql`${workShares.viewCount} + 1` })
    .where(eq(workShares.id, share.id));

  const project = share.projectId
    ? (
        await db
          .select()
          .from(projects)
          .where(eq(projects.id, share.projectId))
          .limit(1)
      )[0]
    : undefined;
  const meta = (project?.meta ?? {}) as Record<string, unknown>;

  return ok({
    status: share.status,
    token: share.token,
    title: share.title || project?.title || "AI 生成作品",
    coverUrl: share.coverUrl || project?.coverUrl || "",
    viewCount: share.viewCount + 1,
    createTime: share.createTime,
    author: typeof meta.author === "string" ? meta.author : "",
    type: meta.type === "image" ? "image" : "video",
    prompt: typeof meta.prompt === "string" ? meta.prompt : "",
    description: typeof meta.description === "string" ? meta.description : "",
    assets: Array.isArray(meta.assets) ? meta.assets : [],
  });
}
