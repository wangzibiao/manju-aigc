import { requirePermission } from "@/server/rbac";
import { ensurePresetScenarios } from "@/server/scenarios/presets";

export const dynamic = "force-dynamic";

function fail(error: unknown, fallback: string): Response {
  const status = (error as { status?: number }).status ?? 400;
  return Response.json(
    { code: status, message: error instanceof Error ? error.message : fallback },
    { status },
  );
}

export async function POST(request: Request) {
  const session = await requirePermission(request, "content:edit");
  if (session instanceof Response) return session;

  try {
    const seeded = await ensurePresetScenarios({ adminId: String(session.id) });
    return Response.json({ code: 0, message: "ok", data: seeded });
  } catch (error) {
    return fail(error, "补齐预设场景失败");
  }
}
