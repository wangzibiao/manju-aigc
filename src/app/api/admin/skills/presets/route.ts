import { requirePermission } from "@/server/rbac";
import { ensurePresetSkills } from "@/server/skills/presets";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await requirePermission(request, "content:edit");
  if (session instanceof Response) return session;

  try {
    const result = await ensurePresetSkills(String(session.id));
    return Response.json({ code: 0, message: "ok", data: result });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: error instanceof Error ? error.message : "补齐预设技能失败" },
      { status },
    );
  }
}
