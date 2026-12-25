import { getSessionUser, unauthorized } from "@/server/auth";
import { getGenerationStatus } from "@/server/creations";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const url = new URL(request.url);
  const type = url.searchParams.get("type") === "video" ? "video" : "image";
  const taskId = url.searchParams.get("task_id") ?? "";
  if (!taskId) return Response.json({ code: 400, message: "缺少任务 ID" }, { status: 400 });

  try {
    const data = await getGenerationStatus(session.id, type, taskId);
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return Response.json(
      { code: 404, message: cause instanceof Error ? cause.message : "任务不存在" },
      { status: 404 },
    );
  }
}
