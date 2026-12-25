import { getSessionUser, unauthorized } from "@/server/auth";
import { resolveGenerationBilling } from "@/server/billing-points";
import { createGeneration } from "@/server/creations";
import { isUploadFile, uploadMedia } from "@/server/uploads";

export const dynamic = "force-dynamic";

const MAX_REFERENCE_FILES = 5;

function jsonUrls(raw: FormDataEntryValue | null): string[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string" && /^https?:\/\//i.test(item))
      : [];
  } catch {
    return [];
  }
}

export async function POST(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const form = await request.formData().catch(() => null);
  if (!form) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const type = String(form.get("type") ?? "image") === "video" ? "video" : "image";
  const prompt = String(form.get("prompt") ?? "").trim();
  if (!prompt) return Response.json({ code: 400, message: "请输入提示词" }, { status: 400 });

  const referenceUrls = [
    String(form.get("reference_url") ?? "").trim(),
    ...jsonUrls(form.get("reference_urls")),
  ].filter((url) => /^https?:\/\//i.test(url));

  const files = [
    form.get("file"),
    ...form.getAll("files"),
  ].filter(isUploadFile).slice(0, MAX_REFERENCE_FILES);

  try {
    for (const file of files) {
      const uploaded = await uploadMedia(file);
      referenceUrls.push(uploaded.url);
    }

    const provider = String(form.get("provider") ?? "").trim();
    const negativePrompt = String(form.get("negative_prompt") ?? "").trim().slice(0, 2_000);
    const idempotencyKey = String(form.get("idempotency_key") ?? "").trim().slice(0, 64);
    const scene = String(form.get("scene") ?? "").trim();
    const resolution = String(form.get("resolution") ?? "").trim();
    const durationRaw = Number(form.get("duration") ?? 0);
    const countRaw = Number(form.get("count") ?? 0);
    const billing = await resolveGenerationBilling({
      type,
      scene,
      resolution,
      duration: Number.isFinite(durationRaw) && durationRaw > 0 ? durationRaw : undefined,
      count: Number.isFinite(countRaw) && countRaw > 0 ? Math.floor(countRaw) : undefined,
    });
    const data = await createGeneration(session.id, {
      type,
      prompt,
      provider,
      referenceUrls: Array.from(new Set(referenceUrls)),
      negativePrompt: negativePrompt || undefined,
      idempotencyKey: idempotencyKey || undefined,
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
      options: {
        aspect_ratio: String(form.get("aspect_ratio") ?? ""),
        duration: String(form.get("duration") ?? ""),
        resolution,
        provider,
        video_style: String(form.get("video_style") ?? ""),
        count: String(form.get("count") ?? ""),
        scene,
        ecom_platform: String(form.get("ecom_platform") ?? "").trim(),
        role: String(form.get("role") ?? "").trim(),
        card_id: String(form.get("card_id") ?? "").trim(),
      },
    });

    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    const status = (cause as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: cause instanceof Error ? cause.message : "创建生成任务失败" },
      { status },
    );
  }
}
