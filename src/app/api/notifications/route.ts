import { getSessionUser, unauthorized } from "@/server/auth";
import {
  createNotifications,
  listNotifications,
  markNotificationsRead,
} from "@/server/notifications";
import { checkRateLimit, RateLimitError } from "@/server/rate-limit";

export const dynamic = "force-dynamic";

function ok<T>(data: T): Response {
  return Response.json({ code: 0, message: "ok", data });
}

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

function normalizeIds(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const result: number[] = [];
  for (const item of value) {
    const id = Number(item);
    if (!Number.isInteger(id) || id <= 0 || result.includes(id)) continue;
    result.push(id);
    if (result.length >= 100) break;
  }
  return result;
}

export async function GET(request: Request) {
  const user = await getSessionUser(request);
  if (!user) return unauthorized();

  const url = new URL(request.url);
  const data = await listNotifications(String(user.id), {
    unreadOnly: url.searchParams.get("filter") === "unread",
    page: Math.max(1, Number(url.searchParams.get("page")) || 1),
    pageSize: Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 20)),
  });

  return ok(data);
}

export async function POST(request: Request) {
  const user = await getSessionUser(request);
  if (!user) return unauthorized();

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  const action = body.action;

  if (action === "read_all") {
    const affected = await markNotificationsRead(String(user.id));
    return ok({ affected });
  }

  if (action === "read") {
    const ids = normalizeIds(body.ids);
    if (!ids.length) return fail("请选择要标记的通知");
    const affected = await markNotificationsRead(String(user.id), ids);
    return ok({ affected });
  }

  if (action === "create") {
    try {
      checkRateLimit({
        key: `notifications:create:${user.id}`,
        limit: 20,
        windowMs: 60_000,
        message: "通知创建过于频繁，请稍后再试",
      });
    } catch (error) {
      if (error instanceof RateLimitError) {
        return fail(error.message, 429);
      }
      throw error;
    }

    // 目前仅允许客户端上报自己任务完成事件，避免被当作任意群发通道。
    if (body.type !== "task") return fail("不支持的通知类型");
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 255) : "";
    if (!title) return fail("缺少通知标题");
    const content = typeof body.content === "string" ? body.content.trim().slice(0, 2000) : "";
    const rawLink = typeof body.link === "string" ? body.link.trim().slice(0, 512) : "";
    const safePrefixes = ["/console", "/projects", "/account"];
    const link = safePrefixes.some((prefix) => rawLink.startsWith(prefix)) ? rawLink : "";

    await createNotifications([
      {
        externalUserId: String(user.id),
        type: "task",
        title,
        content,
        link,
      },
    ]);
    return ok({ created: 1 });
  }

  return fail("不支持的操作");
}
