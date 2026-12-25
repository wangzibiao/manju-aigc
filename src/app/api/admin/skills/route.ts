import { requirePermission } from "@/server/rbac";
import { createSkill, listSkills, type SkillVersionContent } from "@/server/skills/versioning";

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
    const items = await listSkills({
      keyword: url.searchParams.get("keyword") ?? "",
      status: url.searchParams.get("status") ?? "",
    });
    return ok({ items });
  } catch (error) {
    return fail(error, "读取 Skill 列表失败");
  }
}

export async function POST(request: Request) {
  const session = await requirePermission(request, "content:edit");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail(new Error("请求体格式错误"), "请求体格式错误");

  try {
    const result = await createSkill({
      slug: body.slug,
      name: body.name,
      category: body.category,
      description: body.description,
      icon: body.icon,
      createdBy: String(session.id),
      content: body.content as SkillVersionContent | undefined,
    });
    return ok(result);
  } catch (error) {
    return fail(error, "创建 Skill 失败");
  }
}
