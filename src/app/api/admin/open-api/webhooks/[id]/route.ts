import { recordAudit } from "@/server/audit";
import { WEBHOOK_EVENTS, deleteWebhookEndpoint, updateWebhookEndpoint } from "@/server/open-api";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  const session = await requirePermission(request, "openapi:manage");
  if (session instanceof Response) return session;

  const { id } = await params;
  const endpointId = Number(id);
  if (!Number.isInteger(endpointId) || endpointId <= 0) {
    return Response.json({ code: 400, message: "Webhook ID 不合法" }, { status: 400 });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const allowed = new Set<string>(WEBHOOK_EVENTS);
  const events = Array.isArray(body.events)
    ? body.events.filter((item): item is string => typeof item === "string" && allowed.has(item))
    : undefined;

  try {
    const data = await updateWebhookEndpoint(endpointId, {
      name: typeof body.name === "string" ? body.name : undefined,
      url: typeof body.url === "string" ? body.url : undefined,
      secret: typeof body.secret === "string" ? body.secret : undefined,
      events,
      status: typeof body.status === "string" ? body.status : undefined,
    });
    await recordAudit({
      adminId: String(session.id),
      action: "openapi.webhook.update",
      targetType: "webhook_endpoint",
      targetId: String(endpointId),
      after: { name: data.name, url: data.url, events: data.events, status: data.status },
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: error instanceof Error ? error.message : "更新 Webhook 失败" },
      { status },
    );
  }
}

export async function DELETE(request: Request, { params }: Params) {
  const session = await requirePermission(request, "openapi:manage");
  if (session instanceof Response) return session;

  const { id } = await params;
  const endpointId = Number(id);
  if (!Number.isInteger(endpointId) || endpointId <= 0) {
    return Response.json({ code: 400, message: "Webhook ID 不合法" }, { status: 400 });
  }

  await deleteWebhookEndpoint(endpointId);
  await recordAudit({
    adminId: String(session.id),
    action: "openapi.webhook.delete",
    targetType: "webhook_endpoint",
    targetId: String(endpointId),
    ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
  });
  return Response.json({ code: 0, message: "ok", data: null });
}
