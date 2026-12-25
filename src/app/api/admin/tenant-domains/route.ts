import { recordAudit } from "@/server/audit";
import { requirePermission, scopedAgentId } from "@/server/rbac";
import { createTenantDomain, listTenantDomains } from "@/server/tenants";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await requirePermission(request, "system:manage");
  if (session instanceof Response) return session;

  try {
    const items = await listTenantDomains(scopedAgentId(session));
    return Response.json({ code: 0, message: "ok", data: { items } });
  } catch (error) {
    return Response.json(
      { code: 500, message: error instanceof Error ? error.message : "加载域名失败" },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const session = await requirePermission(request, "system:manage");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const scope = scopedAgentId(session);
  const agentId =
    scope !== null ? String(scope) : typeof body.agentId === "string" ? body.agentId.trim() : "0";

  try {
    const data = await createTenantDomain({
      host: typeof body.host === "string" ? body.host : "",
      agentId: /^\d+$/.test(agentId) ? agentId : "0",
      brandName: typeof body.brandName === "string" ? body.brandName : "",
      browserTitle: typeof body.browserTitle === "string" ? body.browserTitle : "",
      logoUrl: typeof body.logoUrl === "string" ? body.logoUrl : "",
      status: Number(body.status ?? 1),
      verified: body.verified === true,
      isPrimary: body.isPrimary === true,
      remark: typeof body.remark === "string" ? body.remark : "",
      createdBy: String(session.id),
    });
    await recordAudit({
      adminId: String(session.id),
      action: "tenant.domain.create",
      targetType: "tenant_domain",
      targetId: String(data.id),
      after: { host: data.host, agentId: data.agentId, brandName: data.brandName },
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: error instanceof Error ? error.message : "创建域名失败" },
      { status },
    );
  }
}
