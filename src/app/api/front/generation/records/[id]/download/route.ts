import { getSessionUser, unauthorized } from "@/server/auth";
import { getGenerationRecord } from "@/server/creations";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id } = await context.params;
  const url = new URL(request.url);
  const index = Math.max(0, Number(url.searchParams.get("asset")) || 0);

  let record;
  try {
    record = await getGenerationRecord(session.id, Number(id));
  } catch {
    return Response.json({ code: 404, message: "生成记录不存在" }, { status: 404 });
  }

  const asset = record.assets[index];
  if (!asset?.url) {
    return Response.json({ code: 404, message: "素材不存在" }, { status: 404 });
  }

  const upstream = await fetch(asset.url, { cache: "no-store" }).catch(() => null);
  if (!upstream || !upstream.ok || !upstream.body) {
    return Response.json({ code: 502, message: "素材下载失败" }, { status: 502 });
  }

  const contentType = upstream.headers.get("content-type") || asset.mime || "application/octet-stream";
  const suffix = contentType.includes("png") ? "png" : contentType.includes("webp") ? "webp" : "jpg";
  const fileName = encodeURIComponent(`generation_${id}_${index + 1}.${suffix}`);

  return new Response(upstream.body, {
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": `attachment; filename*=UTF-8''${fileName}`,
    },
  });
}
