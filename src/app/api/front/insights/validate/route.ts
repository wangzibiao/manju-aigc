import { validateViralInsight } from "@/lib/viral-insight";
import { getSessionUser, unauthorized } from "@/server/auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return Response.json({ code: 400, message: "请求体必须是 JSON 对象" }, { status: 400 });
  }
  const payload = Object.prototype.hasOwnProperty.call(body, "payload") ? body.payload : body;
  const validation = validateViralInsight(payload);
  return Response.json({
    code: 0,
    message: validation.valid ? "ok" : "契约校验未通过",
    data: validation,
  });
}
