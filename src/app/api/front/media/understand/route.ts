import type { MediaIngestResult } from "@/lib/media-ingest";
import { getSessionUser, unauthorized } from "@/server/auth";
import { ingestMediaUrl } from "@/server/media-ingest";
import { processVideoMedia } from "@/server/media-processing";
import { understandVideoMedia } from "@/server/media-understanding";
import { storageKeyFromUrl } from "@/server/storage";

export const dynamic = "force-dynamic";

type UnderstandBody = {
  url?: string;
  media_url?: string;
  scene_threshold?: number;
  max_shots?: number;
};

function errorResponse(cause: unknown): Response {
  const status = (cause as { status?: number }).status ?? 400;
  return Response.json(
    { code: status, message: cause instanceof Error ? cause.message : "视频理解失败" },
    { status },
  );
}

export async function POST(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const body = (await request.json().catch(() => null)) as UnderstandBody | null;
  const inputUrl = String(body?.url ?? body?.media_url ?? "").trim();
  if (!inputUrl) {
    return Response.json({ code: 400, message: "请提供视频链接" }, { status: 400 });
  }

  try {
    let media: MediaIngestResult | null = null;
    let targetUrl = inputUrl;
    if (!storageKeyFromUrl(inputUrl)) {
      media = await ingestMediaUrl(inputUrl, { userId: session.id, folder: "media-ingest" });
      if (!media.stored) {
        throw Object.assign(new Error(media.ingest_note || "链接无法下载为视频"), { status: 400 });
      }
      targetUrl = media.url;
    }

    const threshold = body?.scene_threshold === undefined || body?.scene_threshold === null
      ? NaN
      : Number(body.scene_threshold);
    const maxShots = body?.max_shots === undefined || body?.max_shots === null
      ? NaN
      : Number(body.max_shots);
    const processing = await processVideoMedia(targetUrl, {
      userId: session.id,
      sceneThreshold: Number.isFinite(threshold) ? threshold : undefined,
    });
    const understanding = await understandVideoMedia(processing, {
      userId: session.id,
      maxShots: Number.isFinite(maxShots) ? maxShots : undefined,
    });
    return Response.json({
      code: 0,
      message: "ok",
      data: { media, processing, understanding },
    });
  } catch (cause) {
    return errorResponse(cause);
  }
}
