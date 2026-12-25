import { findLegacyRun, type LegacyRecordKind } from "@/server/compat/legacy-run";
import { getSessionUser, unauthorized } from "@/server/auth";

export const dynamic = "force-dynamic";

const KIND_MAP: Record<string, LegacyRecordKind> = {
  reverse: "reverse_task",
  generation: "generation",
};

export async function GET(
  request: Request,
  context: { params: Promise<{ kind: string; id: string }> },
) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { kind, id } = await context.params;
  const legacyKind = KIND_MAP[kind];
  const legacyId = Number(id);
  if (!legacyKind || !Number.isInteger(legacyId) || legacyId <= 0) {
    return Response.json({ code: 400, message: "记录类型或 ID 不合法" }, { status: 400 });
  }

  const run = await findLegacyRun(session.id, legacyKind, legacyId);
  if (!run) {
    return Response.json({ code: 404, message: "该记录暂无对应 Run" }, { status: 404 });
  }
  return Response.json({ code: 0, message: "ok", data: { run } });
}
