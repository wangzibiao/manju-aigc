import { lookup } from "node:dns/promises";
import { createReadStream } from "node:fs";
import { isIP } from "node:net";
import { Readable } from "node:stream";

import { getSessionUser, unauthorized } from "@/server/auth";
import { mediaMime, resolveMediaFile } from "@/server/media-store";
import { storageRedirectUrl } from "@/server/storage";

export const dynamic = "force-dynamic";

const MEDIA_PREFIX = "/api/media/";
const MAX_REDIRECTS = 4;

function safeName(raw: string | null, fallback: string): string {
  const name = (raw || "").replace(/[\\/:*?"<>|\r\n]/g, "_").trim().slice(0, 120);
  return name || fallback;
}

function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function isPrivateIp(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  const lower = ip.toLowerCase();
  return (
    lower === "::1" ||
    lower.startsWith("fc") ||
    lower.startsWith("fd") ||
    lower.startsWith("fe80") ||
    lower.startsWith("::ffff:127")
  );
}

/** 阻止 SSRF：只允许公网 http(s) 主机，禁止内网 / 回环地址。 */
async function assertPublicHost(hostname: string): Promise<void> {
  const host = hostname.toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) {
    throw new Error("不允许下载该地址");
  }
  if (isIP(host)) {
    if (isPrivateIp(host)) throw new Error("不允许下载内网地址");
    return;
  }
  const records = await lookup(host, { all: true });
  if (!records.length || records.some((record) => isPrivateIp(record.address))) {
    throw new Error("不允许下载内网地址");
  }
}

function localSegments(pathname: string): string[] | null {
  if (!pathname.startsWith(MEDIA_PREFIX)) return null;
  return pathname
    .slice(MEDIA_PREFIX.length)
    .split("/")
    .filter(Boolean)
    .map((segment) => decodeURIComponent(segment));
}

export async function GET(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { searchParams } = new URL(request.url);
  const raw = (searchParams.get("url") || "").trim();
  if (!raw) return Response.json({ code: 400, message: "缺少下载地址" }, { status: 400 });
  const name = safeName(searchParams.get("name"), "download");

  let target: URL | null = null;
  if (raw.startsWith(MEDIA_PREFIX)) {
    try {
      target = new URL(raw, request.url);
    } catch {
      target = null;
    }
  } else {
    try {
      target = new URL(raw);
    } catch {
      return Response.json({ code: 400, message: "下载地址不合法" }, { status: 400 });
    }
    if (target.protocol !== "http:" && target.protocol !== "https:") {
      return Response.json({ code: 400, message: "下载地址不合法" }, { status: 400 });
    }
  }
  if (!target) return Response.json({ code: 400, message: "下载地址不合法" }, { status: 400 });

  // 仅同源媒体走本地读取，绝对地址一律按远程处理并接受 SSRF 校验
  const segments =
    raw.startsWith(MEDIA_PREFIX) && target.origin === new URL(request.url).origin
      ? localSegments(target.pathname)
      : null;
  if (segments) {
    const file = await resolveMediaFile(segments);
    if (!file) {
      // S3 对象本地没有文件：服务端取签名地址后带文件名转发
      const signed = await storageRedirectUrl(segments.join("/"));
      if (!signed) return Response.json({ code: 404, message: "文件不存在" }, { status: 404 });
      const upstream = await fetch(signed, { signal: AbortSignal.timeout(45_000) });
      if (!upstream.ok || !upstream.body) {
        return Response.json({ code: 404, message: "文件不存在" }, { status: 404 });
      }
      const headers: Record<string, string> = {
        "Content-Type": upstream.headers.get("content-type") || mediaMime(segments.at(-1) || ""),
        "Content-Disposition": contentDisposition(name),
        "Cache-Control": "private, max-age=0",
        "X-Content-Type-Options": "nosniff",
      };
      const length = upstream.headers.get("content-length");
      if (length) headers["Content-Length"] = length;
      return new Response(upstream.body, { status: 200, headers });
    }
    const stream = createReadStream(file.filePath);
    return new Response(Readable.toWeb(stream) as unknown as ReadableStream, {
      status: 200,
      headers: {
        "Content-Type": mediaMime(segments.at(-1) || ""),
        "Content-Length": String(file.size),
        "Content-Disposition": contentDisposition(name),
        "Cache-Control": "private, max-age=0",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  try {
    let current = target;
    let response: Response | null = null;
    for (let hop = 0; hop < MAX_REDIRECTS; hop += 1) {
      await assertPublicHost(current.hostname);
      response = await fetch(current, { redirect: "manual", signal: AbortSignal.timeout(45_000) });
      if (![301, 302, 303, 307, 308].includes(response.status)) break;
      const location = response.headers.get("location");
      if (!location) break;
      const next = new URL(location, current);
      if (next.protocol !== "http:" && next.protocol !== "https:") {
        return Response.json({ code: 400, message: "下载地址不合法" }, { status: 400 });
      }
      current = next;
      response = null;
    }
    if (!response || !response.ok || !response.body) {
      return Response.json({ code: 502, message: "文件下载失败" }, { status: 502 });
    }
    const type = response.headers.get("content-type") || "application/octet-stream";
    if (!/^(image|video|audio)\//i.test(type) && type !== "application/octet-stream") {
      return Response.json({ code: 415, message: "该地址不是可下载的媒体文件" }, { status: 415 });
    }
    const headers: Record<string, string> = {
      "Content-Type": type,
      "Content-Disposition": contentDisposition(name),
      "Cache-Control": "private, max-age=0",
      "X-Content-Type-Options": "nosniff",
    };
    const length = response.headers.get("content-length");
    if (length) headers["Content-Length"] = length;
    return new Response(response.body, { status: 200, headers });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "文件下载失败";
    return Response.json({ code: 400, message }, { status: 400 });
  }
}
