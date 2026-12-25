import { getSessionUser, unauthorized } from "@/server/auth";
import { listImageProviders } from "@/server/image";
import { listVideoProviders } from "@/server/video";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const type = new URL(request.url).searchParams.get("type") === "image" ? "image" : "video";

  try {
    const data = type === "image" ? await listImageProviders() : await listVideoProviders();
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return Response.json(
      { code: 500, message: cause instanceof Error ? cause.message : "获取服务商列表失败" },
      { status: 500 },
    );
  }
}
