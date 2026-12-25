import { recordAudit } from "@/server/audit";
import { paymentConfigView, savePaymentConfig } from "@/server/payment-config";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await requirePermission(request, "system:manage");
  if (session instanceof Response) return session;

  try {
    const data = await paymentConfigView();
    return Response.json({ code: 0, message: "ok", data });
  } catch (error) {
    return Response.json(
      { code: 500, message: error instanceof Error ? error.message : "加载支付配置失败" },
      { status: 500 },
    );
  }
}

export async function PUT(request: Request) {
  const session = await requirePermission(request, "system:manage");
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  try {
    const saved = await savePaymentConfig(body, String(session.id));
    await recordAudit({
      adminId: String(session.id),
      action: "payment_config.update",
      targetType: "payment_config",
      targetId: saved.channel,
      after: {
        enabled: saved.enabled,
        app_id: saved.app_id,
        gateway: saved.gateway,
        products: saved.products,
        has_private_key: saved.has_private_key,
      },
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
    });
    return Response.json({ code: 0, message: "ok", data: saved });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: error instanceof Error ? error.message : "保存支付配置失败" },
      { status },
    );
  }
}
