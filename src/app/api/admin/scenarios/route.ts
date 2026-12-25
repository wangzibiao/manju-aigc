import { requirePermission } from "@/server/rbac";
import {
  createScenario,
  listScenarios,
  type ScenarioVersionContent,
} from "@/server/scenarios/store";

export const dynamic = "force-dynamic";

function ok<T>(data: T): Response {
  return Response.json({ code: 0, message: "ok", data });
}

function fail(error: unknown, fallback: string): Response {
  const status = (error as { status?: number }).status ?? 400;
  return Response.json(
    { code: status, message: error instanceof Error ? error.message : fallback },
    { status },
  );
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "content:view");
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  try {
    const items = await listScenarios({
      keyword: url.searchParams.get("keyword") ?? "",
      status: url.searchParams.get("status") ?? "",
    });
    return ok({ items });
  } catch (error) {
    return fail(error, "读取场景列表失败");
  }
}

export async function POST(request: Request) {
  const session = await requirePermission(request, "content:edit");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail(new Error("请求体格式错误"), "请求体格式错误");

  try {
    const result = await createScenario({
      slug: String(body.slug ?? ""),
      title: String(body.title ?? ""),
      subtitle: body.subtitle === undefined ? undefined : String(body.subtitle),
      category: body.category === undefined ? undefined : String(body.category),
      coverUrl: body.coverUrl === undefined ? undefined : String(body.coverUrl),
      navGroup: body.navGroup === undefined ? undefined : String(body.navGroup),
      memberLevelMin: body.memberLevelMin === undefined ? undefined : Number(body.memberLevelMin),
      sort: body.sort === undefined ? undefined : Number(body.sort),
      legacyPaths: body.legacyPaths,
      createdBy: String(session.id),
      content: body.content as ScenarioVersionContent | undefined,
    });
    return ok(result);
  } catch (error) {
    return fail(error, "创建场景失败");
  }
}
