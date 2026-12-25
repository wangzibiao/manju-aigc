import { and, eq } from "drizzle-orm";

import { getSessionUser, unauthorized } from "@/server/auth";
import { db } from "@/server/db";
import { imageProjects } from "@/server/db/schema";
import { saveUploadedMedia } from "@/server/media-store";
import { isUploadFile } from "@/server/uploads";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id } = await params;
  const projectId = Number(id);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    return Response.json({ code: 400, message: "工作流不存在" }, { status: 400 });
  }

  const rows = await db
    .select({ id: imageProjects.id })
    .from(imageProjects)
    .where(and(eq(imageProjects.id, projectId), eq(imageProjects.userId, session.id)))
    .limit(1);
  if (!rows.length) return Response.json({ code: 404, message: "工作流不存在" }, { status: 404 });

  const form = await request.formData().catch(() => null);
  if (!form) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const file = form.get("file");
  if (!isUploadFile(file)) {
    return Response.json({ code: 400, message: "请选择要上传的文件" }, { status: 400 });
  }

  try {
    const url = await saveUploadedMedia(file, `projects-${projectId}`, undefined, "original");
    return Response.json({
      code: 0,
      message: "ok",
      data: { url, fileName: file.name, size: file.size, mime: file.type },
    });
  } catch (cause) {
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "上传失败" },
      { status: 400 },
    );
  }
}
