import { recordAudit } from "@/server/audit";
import { requirePermission, scopedAgentId } from "@/server/rbac";
import { deleteTenantDomain, updateTenantDomain } from "@/server/tenants";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  const session = await requirePermission(request, "system:manage");
  if (session instanceof Response) return session;

  const { id } = await params;
  const domainId = Number(id);
  if (!Number.isInteger(domainId) || domainId <= 0) {
    return Response.json({ code: 400, message: "域名 ID 不合法" }, { status: 400 });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  try {
    const data = await updateTenantDomain(
      domainId,
      {
        host: typeof body.host === "string" ? body.host : undefined,
        brandName: typeof body.brandName === "string" ? body.brandName : undefined,
        browserTitle: typeof body.browserTitle === "string" ? body.browserTitle : undefined,
        logoUrl: typeof body.logoUrl === "string" ? body.logoUrl : undefined,
        status: body.status !== undefined ? Number(body.status) : undefined,
        verified: body.verified !== undefined ? body.verified === true : undefined,
        isPrimary: body.isPrimary !== undefined ? body.isPrimary === true : undefined,
        remark: typeof body.remark === "string" ? body.remark : undefined,
      },
      scopedAgentId(session),
    );
    await recordAudit({
      adminId: String(session.id),
      action: "tenant.domain.update",
      targetType: "tenant_domain",
      targetId: String(domainId),
      after: { host: data.host, brandName: data.brandName, status: data.status, isPrimary: data.isPrimary },
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: error instanceof Error ? error.message : "更新域名失败" },
      { status },
    );
  }
}

export async function DELETE(request: Request, { params }: Params) {
  const session = await requirePermission(request, "system:manage");
  if (session instanceof Response) return session;

  const { id } = await params;
  const domainId = Number(id);
  if (!Number.isInteger(domainId) || domainId <= 0) {
    return Response.json({ code: 400, message: "域名 ID 不合法" }, { status: 400 });
  }

  try {
    await deleteTenantDomain(domainId, scopedAgentId(session));
    await recordAudit({
      adminId: String(session.id),
      action: "tenant.domain.delete",
      targetType: "tenant_domain",
      targetId: String(domainId),
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
    });
    return Response.json({ code: 0, message: "ok", data: null });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: error instanceof Error ? error.message : "删除域名失败" },
      { status },
    );
  }
}
