import { listPackageExtras, savePackageExtra } from "@/server/packages";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "trade:config");
  if (session instanceof Response) return session;

  const data = await listPackageExtras();
  return Response.json({ code: 0, message: "ok", data });
}

export async function POST(request: Request) {
  const session = await requirePermission(request, "trade:config");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  try {
    const data = await savePackageExtra(String(session.id), {
      packageId: Number(body.packageId),
      bonusPoints: Number(body.bonusPoints ?? 0),
      validDays: Number(body.validDays ?? 0),
      recommended: Boolean(body.recommended),
      channelPriceCents: Number(body.channelPriceCents ?? 0),
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "保存套餐扩展失败");
  }
}
