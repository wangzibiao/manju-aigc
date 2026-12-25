import { getSessionUser, unauthorized } from "@/server/auth";
import { resolveReverseBilling } from "@/server/billing-points";
import { createBillingUsageTracker, runWithBillingUsage } from "@/server/billing-usage";
import { createReverseTask, legacyScenarioOperationEnabled } from "@/server/creations";
import { ingestUploadedMedia } from "@/server/media-ingest";
import {
  chargeTool,
  linkToolCharge,
  refundToolCharge,
  settleToolCharge,
  type ToolCharge,
} from "@/server/tool-billing";
import { isUploadFile } from "@/server/uploads";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const form = await request.formData().catch(() => null);
  if (!form) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const file = form.get("file");
  const content = String(form.get("content") ?? "");
  const operation = String(form.get("operation") ?? "").trim() || "video_script_reverse";
  let settings: Record<string, string> | undefined;
  const settingsRaw = String(form.get("settings") ?? "");
  if (settingsRaw) {
    try {
      const parsed = JSON.parse(settingsRaw) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        settings = Object.fromEntries(
          Object.entries(parsed).filter(([, value]) => typeof value === "string"),
        ) as Record<string, string>;
      }
    } catch {
      settings = undefined;
    }
  }

  let charge: ToolCharge | null = null;

  try {
    if (!legacyScenarioOperationEnabled(operation)) {
      const billing = await resolveReverseBilling(operation);
      charge = await chargeTool({ userId: session.id, billing, refType: "reverse_task" });
    }

    let sourceUrl = content;
    let sourceFile = "";
    let media = null;
    if (isUploadFile(file)) {
      media = await ingestUploadedMedia(file, { userId: session.id, folder: "reverse" });
      sourceUrl = media.provider_url || media.url;
      sourceFile = media.file_name;
    }

    const tracker = createBillingUsageTracker();
    const data = await runWithBillingUsage(tracker, () =>
      createReverseTask(session.id, {
        operation,
        platform: String(form.get("platform") ?? ""),
        mediaType: String(form.get("media_type") ?? "video"),
        sourceType: "upload",
        sourceFile: sourceFile || content,
        sourceUrl,
        extractAudio: String(form.get("extract_audio") ?? "1") !== "0",
        userContent: content,
        settings,
        mediaIngest: media,
      }),
    );
    await settleToolCharge(charge, tracker.summary());
    await linkToolCharge(charge, { refType: "reverse_task", refId: String(data.task_id) });
    return Response.json({ code: 0, message: "ok", data: media ? { ...data, media } : data });
  } catch (cause) {
    await refundToolCharge(charge, cause instanceof Error ? cause.message : undefined).catch(
      () => undefined,
    );
    const status = (cause as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: cause instanceof Error ? cause.message : "解析失败" },
      { status },
    );
  }
}
