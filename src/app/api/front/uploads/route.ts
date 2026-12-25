import { getSessionUser, unauthorized } from "@/server/auth";
import { isUploadFile, uploadMedia } from "@/server/uploads";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const form = await request.formData().catch(() => null);
  if (!form) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const file = form.get("file");
  if (!isUploadFile(file)) {
    return Response.json({ code: 400, message: "请选择要上传的文件" }, { status: 400 });
  }

  try {
    const uploaded = await uploadMedia(file);
    return Response.json({ code: 0, message: "ok", data: uploaded });
  } catch (cause) {
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "上传失败" },
      { status: 400 },
    );
  }
}
