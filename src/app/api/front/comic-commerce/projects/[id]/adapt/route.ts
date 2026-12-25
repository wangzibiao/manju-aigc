import { getSessionUser, unauthorized } from "@/server/auth";
import { adaptComicProject } from "@/server/comics";
import { isUploadFile, uploadMedia } from "@/server/uploads";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id } = await context.params;
  const form = await request.formData().catch(() => null);
  if (!form) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const file = form.get("file");
  try {
    const uploaded = isUploadFile(file) ? await uploadMedia(file) : null;
    const data = await adaptComicProject({
      userId: session.id,
      projectId: Number(id),
      productInfo: String(form.get("product_info") ?? ""),
      fileName: uploaded?.fileName || (file instanceof File ? file.name : ""),
      fileUrl: uploaded?.url,
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return Response.json(
      { code: 400, message: cause instanceof Error ? cause.message : "改编失败" },
      { status: 400 },
    );
  }
}
