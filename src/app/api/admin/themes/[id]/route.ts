import { recordAudit } from "@/server/audit";
import { requirePermission } from "@/server/rbac";
import {
  deleteThemeVersion,
  normalizeAgentIds,
  publishThemeVersion,
  rollbackThemeVersion,
  updateThemeVersion,
} from "@/server/site-theme";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  const session = await requirePermission(request, "system:manage");
  if (session instanceof Response) return session;

  const { id } = await params;
  const themeId = Number(id);
  if (!Number.isInteger(themeId) || themeId <= 0) {
    return Response.json({ code: 400, message: "版本 ID 不合法" }, { status: 400 });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const action = String(body.action ?? "update");
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";

  try {
    if (action === "publish") {
      const data = await publishThemeVersion(themeId, String(session.id));
      await recordAudit({
        adminId: String(session.id),
        action: "theme.publish",
        targetType: "site_theme_version",
        targetId: String(themeId),
        after: { name: data.name, rolloutPercent: data.rolloutPercent, targetAgentIds: data.targetAgentIds },
        ip,
      });
      return Response.json({ code: 0, message: "ok", data });
    }

    if (action === "rollback") {
      const data = await rollbackThemeVersion(themeId, String(session.id));
      await recordAudit({
        adminId: String(session.id),
        action: "theme.rollback",
        targetType: "site_theme_version",
        targetId: String(themeId),
        after: { name: data.name, version: data.version },
        ip,
      });
      return Response.json({ code: 0, message: "ok", data });
    }

    const data = await updateThemeVersion(themeId, {
      name: typeof body.name === "string" ? body.name : undefined,
      note: typeof body.note === "string" ? body.note : undefined,
      rolloutPercent: body.rolloutPercent !== undefined ? Number(body.rolloutPercent) : undefined,
      targetAgentIds: body.targetAgentIds !== undefined ? normalizeAgentIds(body.targetAgentIds) : undefined,
      tokens: body.tokens,
    });
    await recordAudit({
      adminId: String(session.id),
      action: "theme.update",
      targetType: "site_theme_version",
      targetId: String(themeId),
      after: { name: data.name, tokens: data.tokens, rolloutPercent: data.rolloutPercent },
      ip,
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: error instanceof Error ? error.message : "主题操作失败" },
      { status },
    );
  }
}

export async function DELETE(request: Request, { params }: Params) {
  const session = await requirePermission(request, "system:manage");
  if (session instanceof Response) return session;

  const { id } = await params;
  const themeId = Number(id);
  if (!Number.isInteger(themeId) || themeId <= 0) {
    return Response.json({ code: 400, message: "版本 ID 不合法" }, { status: 400 });
  }

  try {
    await deleteThemeVersion(themeId);
    await recordAudit({
      adminId: String(session.id),
      action: "theme.delete",
      targetType: "site_theme_version",
      targetId: String(themeId),
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
    });
    return Response.json({ code: 0, message: "ok", data: null });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: error instanceof Error ? error.message : "删除失败" },
      { status },
    );
  }
}
