import { recordAudit } from "@/server/audit";
import { WEBHOOK_EVENTS, createWebhookEndpoint, listWebhookEndpoints } from "@/server/open-api";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

function readEvents(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const allowed = new Set<string>(WEBHOOK_EVENTS);
  return input.filter((item): item is string => typeof item === "string" && allowed.has(item));
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "openapi:manage");
  if (session instanceof Response) return session;

  try {
    const items = await listWebhookEndpoints();
    return Response.json({ code: 0, message: "ok", data: { items, events: WEBHOOK_EVENTS } });
  } catch (error) {
    return Response.json(
      { code: 500, message: error instanceof Error ? error.message : "加载 Webhook 失败" },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const session = await requirePermission(request, "openapi:manage");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  try {
    const data = await createWebhookEndpoint({
      name: typeof body.name === "string" ? body.name.trim() : "",
      url: typeof body.url === "string" ? body.url.trim() : "",
      secret: typeof body.secret === "string" ? body.secret.trim() : "",
      events: readEvents(body.events),
      createdBy: String(session.id),
    });
    await recordAudit({
      adminId: String(session.id),
      action: "openapi.webhook.create",
      targetType: "webhook_endpoint",
      targetId: String(data.id),
      after: { name: data.name, url: data.url, events: data.events },
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: error instanceof Error ? error.message : "创建 Webhook 失败" },
      { status },
    );
  }
}
