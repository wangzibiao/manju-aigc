import { getSessionUser, unauthorized } from "@/server/auth";
import {
  AssemblyError,
  assembleViralCloneFilm,
  getViralCloneAssembly,
} from "@/server/viral-clone-assembly";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function fail(cause: unknown) {
  const status = cause instanceof AssemblyError ? cause.status : 400;
  return Response.json(
    { code: status, message: cause instanceof Error ? cause.message : "成片操作失败" },
    { status },
  );
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id } = await context.params;
  try {
    const view = await getViralCloneAssembly(session.id, Number(id));
    return Response.json({ code: 0, message: "ok", data: view });
  } catch (cause) {
    return fail(cause);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ code: 400, message: "请求体必须是 JSON 对象" }, { status: 400 });
  }
  const action = typeof (body as Record<string, unknown>).action === "string"
    ? ((body as Record<string, unknown>).action as string)
    : "";
  if (action !== "assemble") {
    return Response.json({ code: 400, message: "未知操作" }, { status: 400 });
  }

  const { id } = await context.params;
  try {
    const data = await assembleViralCloneFilm(session.id, Number(id));
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause);
  }
}
