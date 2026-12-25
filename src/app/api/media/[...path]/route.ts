import { createReadStream } from "node:fs";
import { Readable } from "node:stream";

import { mediaMime, parseRange, resolveMediaFile } from "@/server/media-store";
import { storageKeyFromUrl, storageRedirectUrl } from "@/server/storage";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ path?: string[] }> };

export async function GET(request: Request, { params }: Params) {
  const { path } = await params;
  const segments = path ?? [];
  const key = storageKeyFromUrl(`/api/media/${segments.join("/")}`);
  if (key) {
    const signed = await storageRedirectUrl(key);
    if (signed) {
      return new Response(null, {
        status: 302,
        headers: {
          Location: signed,
          "Cache-Control": "private, max-age=60",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
  }

  const file = await resolveMediaFile(segments);
  if (!file) return new Response("Not found", { status: 404 });

  const fileName = (path ?? []).at(-1) || "";
  const headers: Record<string, string> = {
    "Content-Type": mediaMime(fileName),
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  };

  const range = parseRange(request.headers.get("range"), file.size);
  if (range === "invalid") {
    return new Response(null, {
      status: 416,
      headers: { ...headers, "Content-Range": `bytes */${file.size}` },
    });
  }

  if (range) {
    const { start, end } = range;
    const stream = createReadStream(file.filePath, { start, end });
    return new Response(Readable.toWeb(stream) as unknown as ReadableStream, {
      status: 206,
      headers: {
        ...headers,
        "Content-Range": `bytes ${start}-${end}/${file.size}`,
        "Content-Length": String(end - start + 1),
      },
    });
  }

  const stream = createReadStream(file.filePath);
  return new Response(Readable.toWeb(stream) as unknown as ReadableStream, {
    status: 200,
    headers: { ...headers, "Content-Length": String(file.size) },
  });
}
