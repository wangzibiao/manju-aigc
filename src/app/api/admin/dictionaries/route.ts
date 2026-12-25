import { requirePermission } from "@/server/rbac";
import { createDictionary, listDictionaries } from "@/server/dictionaries/store";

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
    const items = await listDictionaries({
      keyword: url.searchParams.get("keyword") ?? "",
      status: url.searchParams.get("status") ?? "",
    });
    return ok({ items });
  } catch (error) {
    return fail(error, "读取字典列表失败");
  }
}

export async function POST(request: Request) {
  const session = await requirePermission(request, "content:edit");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail(new Error("请求体格式错误"), "请求体格式错误");

  try {
    const result = await createDictionary({
      namespace: body.namespace,
      key: body.key,
      label: body.label,
      description: body.description,
      sort: body.sort,
      createdBy: String(session.id),
      payload: body.payload,
      schemaVersion: body.schemaVersion,
    });
    return ok(result);
  } catch (error) {
    return fail(error, "创建字典失败");
  }
}
