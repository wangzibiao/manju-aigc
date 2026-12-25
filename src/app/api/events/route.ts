import { EVENT_NAMES, recordEvent } from "@/server/analytics";
import { getSessionUser } from "@/server/auth";

export const dynamic = "force-dynamic";

const WINDOW_MS = 60_000;
const MAX_EVENTS_PER_WINDOW = 120;
const hits = new Map<string, number[]>();

function rateLimited(key: string): boolean {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((time) => now - time < WINDOW_MS);
  if (list.length >= MAX_EVENTS_PER_WINDOW) {
    hits.set(key, list);
    return true;
  }
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) hits.clear();
  return false;
}

function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
}

export async function POST(request: Request) {
  if (rateLimited(clientIp(request))) {
    return Response.json({ code: 429, message: "上报过于频繁" }, { status: 429 });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.eventName !== "string") {
    return Response.json({ code: 400, message: "事件格式错误" }, { status: 400 });
  }

  const eventName = body.eventName.trim();
  if (!(EVENT_NAMES as readonly string[]).includes(eventName)) {
    return Response.json({ code: 400, message: "未登记的事件名" }, { status: 400 });
  }

  const props =
    body.props && typeof body.props === "object" && !Array.isArray(body.props)
      ? (body.props as Record<string, unknown>)
      : {};
  if (JSON.stringify(props).length > 4000) {
    return Response.json({ code: 400, message: "事件属性过大" }, { status: 400 });
  }

  const user = await getSessionUser(request).catch(() => null);
  const projectId = Number(body.projectId ?? 0);

  await recordEvent({
    eventName,
    eventKey: typeof body.eventKey === "string" ? body.eventKey : "",
    externalUserId: user ? String(user.id) : "",
    agentId: user && user.agent_id > 0 ? String(user.agent_id) : "",
    sessionId: typeof body.sessionId === "string" ? body.sessionId : "",
    projectId: Number.isFinite(projectId) && projectId > 0 ? projectId : undefined,
    page: typeof body.page === "string" ? body.page : "",
    source: "web",
    props,
  });

  return Response.json({ code: 0, message: "ok", data: { accepted: true } });
}
