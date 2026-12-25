import {
  LEGACY_BILLING_MATRIX_MESSAGE,
  billingMatrixOverview,
} from "@/server/billing";
import { saveBillingWriteSet } from "@/server/api-methods/billing-save";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

function fail(message: string, status = 400): Response {
  return Response.json({ code: status, message }, { status });
}

export async function GET(request: Request) {
  const session = await requirePermission(request, "trade:view");
  if (session instanceof Response) return session;

  try {
    const data = await billingMatrixOverview();
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : "接口方法定价获取失败", 502);
  }
}

export async function POST() {
  return fail(LEGACY_BILLING_MATRIX_MESSAGE, 410);
}

export async function PATCH() {
  return fail(LEGACY_BILLING_MATRIX_MESSAGE, 410);
}

export async function DELETE() {
  return fail(LEGACY_BILLING_MATRIX_MESSAGE, 410);
}

export async function PUT(request: Request) {
  const session = await requirePermission(request, "trade:config");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail("请求体格式错误");

  try {
    const result = await saveBillingWriteSet({
      adminId: String(session.id),
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
      channelCosts: [body],
    });
    return Response.json({ code: 0, message: "ok", data: result.channels[0] });
  } catch (cause) {
    const status = (cause as { status?: number }).status ?? 400;
    return fail(cause instanceof Error ? cause.message : "保存成本配置失败", status);
  }
}
