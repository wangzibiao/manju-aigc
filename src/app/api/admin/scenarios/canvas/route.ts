import { requirePermission } from "@/server/rbac";
import { approveCanvasScenario, publishCanvasAsScenario } from "@/server/scenarios/publish";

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

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail(new Error("请求体格式错误"), "请求体格式错误");

  const adminId = String(session.id);
  try {
    if (body.action === "approve") {
      const result = await approveCanvasScenario({
        adminId,
        scenarioId: Number(body.scenarioId),
        version: Number(body.version),
      });
      return Response.json({ code: 0, message: "ok", data: result });
    }
    const result = await publishCanvasAsScenario({
      adminId,
      projectId: Number(body.projectId),
      slug: String(body.slug ?? ""),
      title: String(body.title ?? ""),
      subtitle: body.subtitle === undefined ? undefined : String(body.subtitle),
      category: body.category === undefined ? undefined : String(body.category),
      coverUrl: body.coverUrl === undefined ? undefined : String(body.coverUrl),
      navGroup: body.navGroup === undefined ? undefined : String(body.navGroup),
      sort: body.sort === undefined ? undefined : Number(body.sort),
      maxPoints: body.maxPoints === undefined ? undefined : Number(body.maxPoints),
    });
    return Response.json({ code: 0, message: "ok", data: result });
  } catch (error) {
    return fail(error, "画布发布为场景失败");
  }
}
