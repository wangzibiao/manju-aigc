import { recordAudit } from "@/server/audit";
import { requirePermission } from "@/server/rbac";
import { createThemeVersion, listThemeVersions, normalizeAgentIds } from "@/server/site-theme";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await requirePermission(request, "system:manage");
  if (session instanceof Response) return session;

  try {
    const items = await listThemeVersions();
    return Response.json({ code: 0, message: "ok", data: { items } });
  } catch (error) {
    return Response.json(
      { code: 500, message: error instanceof Error ? error.message : "加载主题版本失败" },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const session = await requirePermission(request, "system:manage");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  try {
    const data = await createThemeVersion({
      name: typeof body.name === "string" ? body.name : "",
      note: typeof body.note === "string" ? body.note : "",
      rolloutPercent: Number(body.rolloutPercent ?? 100),
      targetAgentIds: normalizeAgentIds(body.targetAgentIds),
      tokens: body.tokens,
      createdBy: String(session.id),
    });
    await recordAudit({
      adminId: String(session.id),
      action: "theme.create",
      targetType: "site_theme_version",
      targetId: String(data.id),
      after: { name: data.name, tokens: data.tokens, rolloutPercent: data.rolloutPercent },
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: error instanceof Error ? error.message : "创建主题版本失败" },
      { status },
    );
  }
}
