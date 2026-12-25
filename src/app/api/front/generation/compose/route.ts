import { getSessionUser, unauthorized } from "@/server/auth";
import { resolveGenerationBilling } from "@/server/billing-points";
import { composeImageGeneration, type ComposeMode } from "@/server/compose";
import { isUploadFile, uploadMedia } from "@/server/uploads";

export const dynamic = "force-dynamic";

const MODES: ComposeMode[] = ["image_swap", "item_replace", "ecom_gallery"];

async function uploadImage(file: FormDataEntryValue | null): Promise<string> {
  if (!isUploadFile(file)) return "";
  if (file.type && !file.type.startsWith("image/")) {
    throw Object.assign(new Error("请上传图片文件"), { status: 400 });
  }
  const uploaded = await uploadMedia(file);
  return uploaded.url;
}

export async function POST(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const form = await request.formData().catch(() => null);
  if (!form) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const rawMode = String(form.get("mode") ?? "image_swap") as ComposeMode;
  if (!MODES.includes(rawMode)) {
    return Response.json({ code: 400, message: "不支持的图片处理模式" }, { status: 400 });
  }

  try {
    const itemUrl = await uploadImage(form.get("item"));
    const referenceUrl = await uploadImage(form.get("reference"));
    const galleryFiles = form.getAll("files").filter(isUploadFile).slice(0, 5);
    const imageUrls: string[] = [];
    for (const file of galleryFiles) {
      if (file.type && !file.type.startsWith("image/")) continue;
      const uploaded = await uploadMedia(file);
      imageUrls.push(uploaded.url);
    }
    const typedReference = String(form.get("reference_url") ?? "").trim();
    const typedItem = String(form.get("item_url") ?? "").trim();

    if (rawMode === "ecom_gallery" && !imageUrls.length) {
      return Response.json({ code: 400, message: "请先上传商品图片" }, { status: 400 });
    }
    if (rawMode !== "ecom_gallery" && !(itemUrl || typedItem) && !(referenceUrl || typedReference)) {
      return Response.json({ code: 400, message: "请上传物品图和参考图" }, { status: 400 });
    }

    const resolution = String(form.get("resolution") ?? "").trim();
    const billing = await resolveGenerationBilling({ type: "image", scene: rawMode, resolution });
    const data = await composeImageGeneration(session.id, {
      mode: rawMode,
      prompt: String(form.get("prompt") ?? ""),
      itemUrl: itemUrl || typedItem,
      referenceUrl: referenceUrl || typedReference,
      imageUrls,
      aspectRatio: String(form.get("aspect_ratio") ?? ""),
      resolution,
      provider: String(form.get("provider") ?? ""),
      pose: String(form.get("pose") ?? ""),
      angle: String(form.get("angle") ?? ""),
      style: String(form.get("style") ?? ""),
      billing: billing
        ? {
            points: billing.points,
            scene: billing.scene,
            remark: billing.remark,
            dynamicRules: billing.dynamicRules,
            pricing: billing.pricing,
            usage: billing.usage,
          }
        : undefined,
    });

    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    const status = (cause as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: cause instanceof Error ? cause.message : "创建图片任务失败" },
      { status },
    );
  }
}
