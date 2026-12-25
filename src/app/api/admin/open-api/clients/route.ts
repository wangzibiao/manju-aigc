import { recordAudit } from "@/server/audit";
import { API_SCOPES, OWNER_API_SCOPES, createApiClient, listApiClients } from "@/server/open-api";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

function readScopes(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const allowed = new Set<string>(API_SCOPES);
  return input.filter((item): item is string => typeof item === "string" && allowed.has(item));
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "openapi:manage");
  if (session instanceof Response) return session;

  try {
    const items = await listApiClients();
    return Response.json({
      code: 0,
      message: "ok",
      data: { items, scopes: API_SCOPES, ownerScopes: OWNER_API_SCOPES },
    });
  } catch (error) {
    return Response.json(
      { code: 500, message: error instanceof Error ? error.message : "加载客户端失败" },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const session = await requirePermission(request, "openapi:manage");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) return Response.json({ code: 400, message: "请填写客户端名称" }, { status: 400 });

  const scopes = readScopes(body.scopes);
  if (!scopes.length) return Response.json({ code: 400, message: "至少选择一个权限范围" }, { status: 400 });

  const rawOwner = body.userId ?? body.user_id;
  let userId: number | null = null;
  if (rawOwner !== null && rawOwner !== undefined && rawOwner !== "") {
    const parsed = Number(rawOwner);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      return Response.json({ code: 400, message: "绑定用户 ID 不合法" }, { status: 400 });
    }
    userId = parsed;
  }

  try {
    const data = await createApiClient({
      name,
      userId,
      scopes,
      rateLimitPerMin: Number(body.rateLimitPerMin ?? 60),
      remark: typeof body.remark === "string" ? body.remark : "",
      createdBy: String(session.id),
    });
    await recordAudit({
      adminId: String(session.id),
      action: "openapi.client.create",
      targetType: "api_client",
      targetId: String(data.client.id),
      after: {
        name: data.client.name,
        userId: data.client.userId,
        ownerUsername: data.client.ownerUsername,
        scopes: data.client.scopes,
        keyPrefix: data.client.keyPrefix,
      },
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: error instanceof Error ? error.message : "创建客户端失败" },
      { status },
    );
  }
}
