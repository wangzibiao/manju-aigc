import { getSessionUser, unauthorized } from "@/server/auth";
import { resolveToolBilling } from "@/server/billing-points";
import { createBillingUsageTracker, runWithBillingUsage } from "@/server/billing-usage";
import { analyzeProductRequirement } from "@/server/compose";
import {
  chargeTool,
  linkToolCharge,
  refundToolCharge,
  settleToolCharge,
  type ToolCharge,
} from "@/server/tool-billing";
import { isUploadFile, uploadMedia } from "@/server/uploads";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const form = await request.formData().catch(() => null);
  if (!form) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const text = String(form.get("text") ?? "");
  const files = form
    .getAll("files")
    .filter(isUploadFile)
    .slice(0, 3)
    .filter((file) => !file.type || file.type.startsWith("image/"));

  if (!text.trim() && !files.length) {
    return Response.json({ code: 400, message: "请先上传商品图或填写需求描述" }, { status: 400 });
  }

  let charge: ToolCharge | null = null;

  try {
    const billing = await resolveToolBilling("product_analysis", { remark: "商品信息分析" });
    charge = await chargeTool({
      userId: session.id,
      billing,
      refType: "product_analysis",
    });

    const imageUrls: string[] = [];
    for (const file of files) {
      const uploaded = await uploadMedia(file);
      imageUrls.push(uploaded.url);
    }

    const tracker = createBillingUsageTracker();
    const data = await runWithBillingUsage(tracker, () =>
      analyzeProductRequirement(session.id, { text, imageUrls }),
    );
    await settleToolCharge(charge, tracker.summary());
    await linkToolCharge(charge, { refType: "product_analysis", refId: "ok" });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    await refundToolCharge(charge, cause instanceof Error ? cause.message : undefined).catch(
      () => undefined,
    );
    const status = (cause as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: cause instanceof Error ? cause.message : "产品分析失败" },
      { status },
    );
  }
}
