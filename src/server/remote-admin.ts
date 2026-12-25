import { handleManageRequest } from "@/server/manage";
import { ManageError } from "@/server/manage-shared";

export class RemoteAdminError extends Error {
  code: number;
  status: number;

  constructor(message: string, code = 400, status = 200) {
    super(message);
    this.name = "RemoteAdminError";
    this.code = code;
    this.status = status;
  }
}

function readBearerToken(request: Request): string {
  const header = request.headers.get("authorization")?.trim() ?? "";
  return header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
}

/**
 * 后台本地请求：保留原有调用签名，内部改走本地分发器，不再访问源站。
 */
export async function remoteAdminRequest<T>(
  request: Request,
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const token = readBearerToken(request);
  if (!token) throw new RemoteAdminError("请先登录", 401, 401);

  const headers: Record<string, string> = {
    Accept: "application/json",
    Authorization: `Bearer ${token}`,
  };
  let payload: string | undefined;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(options.body);
  }

  try {
    const local = new Request(`http://local${path}`, {
      method: options.method ?? "GET",
      headers,
      body: payload,
    });
    const data = await handleManageRequest(local, path, options.method ?? "GET", {
      enforcePermissions: false,
      audit: false,
    });
    return data as T;
  } catch (error) {
    if (error instanceof ManageError) {
      throw new RemoteAdminError(error.message, error.code, error.status);
    }
    throw new RemoteAdminError(
      error instanceof Error ? error.message : "后台接口请求失败",
      502,
      502,
    );
  }
}
