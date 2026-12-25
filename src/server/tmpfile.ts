/**
 * tmpfile.link 匿名临时上传。
 * 仅作为「未配置对象存储且没有公开域名」时给模型供应商拉取素材的兜底；
 * 站内资产自身的持久化走 storage.ts（S3 或本地磁盘）。
 */
const UPLOAD_TIMEOUT_MS = 120_000;
const MAX_BYTES = 100 * 1024 * 1024;

function apiBase(): string {
  return (process.env.TMPFILE_API_BASE || "https://tmpfile.link").replace(/\/+$/, "");
}

export async function uploadToTmpfile(file: File): Promise<string> {
  if (file.size <= 0) throw new Error("上传文件为空");
  if (file.size > MAX_BYTES) throw new Error("文件超过 100MB，无法转存");

  const form = new FormData();
  form.append("file", file, file.name || "upload");

  const headers: Record<string, string> = {};
  const userId = process.env.TMPFILE_USER_ID?.trim();
  const authToken = process.env.TMPFILE_AUTH_TOKEN?.trim();
  if (userId && authToken) {
    headers["X-User-Id"] = userId;
    headers["X-Auth-Token"] = authToken;
  }

  let response: Response;
  try {
    response = await fetch(`${apiBase()}/api/upload`, {
      method: "POST",
      headers,
      body: form,
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : "网络异常";
    throw new Error(`临时文件上传失败：${reason}`);
  }
  if (!response.ok) {
    throw new Error(`临时文件上传失败（HTTP ${response.status}）`);
  }

  const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  const url = typeof payload?.downloadLink === "string" ? payload.downloadLink.trim() : "";
  if (!url || !/^https?:\/\//i.test(url)) {
    throw new Error("临时文件服务未返回有效下载地址");
  }
  return url;
}
