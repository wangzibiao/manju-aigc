import { getSessionUser, unauthorized } from "@/server/auth";
import { resolveReverseBilling } from "@/server/billing-points";
import { createBillingUsageTracker, runWithBillingUsage } from "@/server/billing-usage";
import { createReverseTask, legacyScenarioOperationEnabled } from "@/server/creations";
import { ingestMediaUrl } from "@/server/media-ingest";
import {
  chargeTool,
  linkToolCharge,
  refundToolCharge,
  settleToolCharge,
  type ToolCharge,
} from "@/server/tool-billing";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const body = (await request.json().catch(() => null)) as
    | {
        url?: string;
        content?: string;
        operation?: string;
        platform?: string;
        media_type?: string;
        extract_audio?: string;
        settings?: Record<string, string>;
      }
    | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const operation = (body.operation ?? "").trim() || "video_script_reverse";
  let charge: ToolCharge | null = null;

  try {
    if (!legacyScenarioOperationEnabled(operation)) {
      const billing = await resolveReverseBilling(operation);
      charge = await chargeTool({ userId: session.id, billing, refType: "reverse_task" });
    }

    const raw = String(body.url || body.content || "");
    const media = /^https?:\/\//i.test(raw)
      ? await ingestMediaUrl(raw, { userId: session.id, folder: "reverse" })
      : null;
    const tracker = createBillingUsageTracker();
    const data = await runWithBillingUsage(tracker, () =>
      createReverseTask(session.id, {
        operation,
        platform: body.platform ?? "",
        mediaType: body.media_type ?? "video",
        sourceType: "url",
        // 只有转存成功才替换为站内地址；分享页下载失败时保留原链接继续解析。
        sourceUrl: media?.stored ? media.provider_url : raw,
        sourceFile: media?.stored ? media.file_name : "",
        extractAudio: body.extract_audio !== "0",
        userContent: body.content || "",
        settings: body.settings,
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
