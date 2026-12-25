import { getSessionUser, unauthorized } from "@/server/auth";
import { ingestMediaUrl, ingestUploadedMedia } from "@/server/media-ingest";
import { isUploadFile } from "@/server/uploads";

export const dynamic = "force-dynamic";

function errorResponse(cause: unknown): Response {
  const status = (cause as { status?: number }).status ?? 400;
  return Response.json(
    { code: status, message: cause instanceof Error ? cause.message : "媒体处理失败" },
    { status },
  );
}

export async function POST(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const contentType = request.headers.get("content-type") ?? "";
  try {
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData().catch(() => null);
      if (!form) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });
      const file = form.get("file");
      if (!isUploadFile(file)) {
        return Response.json({ code: 400, message: "请选择要上传的文件" }, { status: 400 });
      }
      const data = await ingestUploadedMedia(file, { userId: session.id, folder: "media-ingest" });
      return Response.json({ code: 0, message: "ok", data });
    }

    const body = (await request.json().catch(() => null)) as { url?: string } | null;
    const url = String(body?.url ?? "").trim();
    if (!url) {
      return Response.json({ code: 400, message: "请提供媒体链接" }, { status: 400 });
    }
    const data = await ingestMediaUrl(url, { userId: session.id, folder: "media-ingest" });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return errorResponse(cause);
  }
}
