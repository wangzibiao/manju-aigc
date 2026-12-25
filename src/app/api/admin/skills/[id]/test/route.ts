import { requirePermission } from "@/server/rbac";
import { runSkillPlayground } from "@/server/skills/playground";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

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

export async function POST(request: Request, { params }: Params) {
  const session = await requirePermission(request, "content:edit");
  if (session instanceof Response) return session;

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail(new Error("请求体格式错误"), "请求体格式错误");

  try {
    return ok(
      await runSkillPlayground({
        skillId: id,
        version: body.version,
        inputs: body.inputs,
        adminId: String(session.id),
      }),
    );
  } catch (error) {
    return fail(error, "沙箱试跑失败");
  }
}
