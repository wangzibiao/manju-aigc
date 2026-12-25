import { recordAudit } from "@/server/audit";
import { API_SCOPES, deleteApiClient, updateApiClient } from "@/server/open-api";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  const session = await requirePermission(request, "openapi:manage");
  if (session instanceof Response) return session;

  const { id } = await params;
  const clientId = Number(id);
  if (!Number.isInteger(clientId) || clientId <= 0) {
    return Response.json({ code: 400, message: "客户端 ID 不合法" }, { status: 400 });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const allowed = new Set<string>(API_SCOPES);
  const scopes = Array.isArray(body.scopes)
    ? body.scopes.filter((item): item is string => typeof item === "string" && allowed.has(item))
    : undefined;

  const hasOwnerField = "userId" in body || "user_id" in body;
  let userId: number | null | undefined;
  if (hasOwnerField) {
    const rawOwner = body.userId ?? body.user_id;
    if (rawOwner === null || rawOwner === undefined || rawOwner === "") {
      userId = null;
    } else {
      const parsed = Number(rawOwner);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        return Response.json({ code: 400, message: "绑定用户 ID 不合法" }, { status: 400 });
      }
      userId = parsed;
    }
  }

  try {
    const data = await updateApiClient(clientId, {
      name: typeof body.name === "string" ? body.name : undefined,
      userId,
      scopes,
      rateLimitPerMin: body.rateLimitPerMin !== undefined ? Number(body.rateLimitPerMin) : undefined,
      status: typeof body.status === "string" ? body.status : undefined,
      remark: typeof body.remark === "string" ? body.remark : undefined,
    });
    await recordAudit({
      adminId: String(session.id),
      action: "openapi.client.update",
      targetType: "api_client",
      targetId: String(clientId),
      after: {
        name: data.name,
        userId: data.userId,
        ownerUsername: data.ownerUsername,
        scopes: data.scopes,
        status: data.status,
        rateLimitPerMin: data.rateLimitPerMin,
      },
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: error instanceof Error ? error.message : "更新客户端失败" },
      { status },
    );
  }
}

export async function DELETE(request: Request, { params }: Params) {
  const session = await requirePermission(request, "openapi:manage");
  if (session instanceof Response) return session;

  const { id } = await params;
  const clientId = Number(id);
  if (!Number.isInteger(clientId) || clientId <= 0) {
    return Response.json({ code: 400, message: "客户端 ID 不合法" }, { status: 400 });
  }

  await deleteApiClient(clientId);
  await recordAudit({
    adminId: String(session.id),
    action: "openapi.client.delete",
    targetType: "api_client",
    targetId: String(clientId),
    ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
  });
  return Response.json({ code: 0, message: "ok", data: null });
}
