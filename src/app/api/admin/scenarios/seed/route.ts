import { requirePermission } from "@/server/rbac";
import { ensureComicAdaptScenario } from "@/server/scenarios/comic-adapt";
import { ensureEcomVisualScenario } from "@/server/scenarios/ecom";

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
    const seed = await ensureEcomVisualScenario({ adminId: String(session.id) });
    const comic = await ensureComicAdaptScenario({ adminId: String(session.id) });
    return Response.json({ code: 0, message: "ok", data: { ...seed, comic } });
  } catch (error) {
    return fail(error, "初始化电商场景失败");
  }
}
