import { getSessionUser, unauthorized } from "@/server/auth";
import { deleteGenerationRecord, getGenerationRecord } from "@/server/creations";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id } = await context.params;
  try {
    const data = await getGenerationRecord(session.id, Number(id));
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return Response.json(
      { code: 404, message: cause instanceof Error ? cause.message : "生成记录不存在" },
      { status: 404 },
    );
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const { id } = await context.params;
  await deleteGenerationRecord(session.id, Number(id));
  return Response.json({ code: 0, message: "ok", data: null });
}
