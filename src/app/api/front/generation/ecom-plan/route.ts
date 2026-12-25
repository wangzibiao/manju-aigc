import { getSessionUser, unauthorized } from "@/server/auth";
import { resolveToolBilling } from "@/server/billing-points";
import { createBillingUsageTracker, runWithBillingUsage } from "@/server/billing-usage";
import { buildEcomPlan } from "@/server/ecom-visual";
import {
  chargeTool,
  linkToolCharge,
  refundToolCharge,
  settleToolCharge,
  type ToolCharge,
} from "@/server/tool-billing";
import { isUploadFile, uploadMedia } from "@/server/uploads";
import {
  ecommercePlatformById,
  type EcomScope,
  type EcomTextMode,
  type EcomPlanResponse,
} from "@/lib/ecommerce-visual";

export const dynamic = "force-dynamic";

const MAX_FILES = 5;

function urlsOf(raw: FormDataEntryValue | null): string[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string" && /^https?:\/\//i.test(item))
      : [];
  } catch {
    return [];
  }
}

function scopeOf(raw: FormDataEntryValue | null): EcomScope {
  const value = String(raw ?? "");
  return value === "main" || value === "detail" ? value : "both";
}

export async function POST(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const form = await request.formData().catch(() => null);
  if (!form) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const platformId = String(form.get("platform") ?? "douyin_shop").trim();
  const platform = ecommercePlatformById(platformId);
  if (platform.id !== platformId) {
    return Response.json({ code: 400, message: "不支持的电商平台" }, { status: 400 });
  }

  const imageUrls = [...urlsOf(form.get("image_urls")), String(form.get("reference_url") ?? "").trim()]
    .filter((url) => /^https?:\/\//i.test(url));

  const productName = String(form.get("product_name") ?? "");
  const requirement = String(form.get("requirement") ?? "");
  const files = form
    .getAll("files")
    .filter(isUploadFile)
    .slice(0, MAX_FILES)
    .filter((file) => !file.type || file.type.startsWith("image/"));

  if (!productName.trim() && !requirement.trim() && !imageUrls.length && !files.length) {
    return Response.json({ code: 400, message: "请先上传商品图或填写商品信息" }, { status: 400 });
  }

  let charge: ToolCharge | null = null;

  try {
    const billing = await resolveToolBilling("ecom_plan", { remark: "电商视觉方案 · 生成方案" });
    charge = await chargeTool({
      userId: session.id,
      billing,
      refType: "ecom_plan",
    });

    for (const file of files) {
      const uploaded = await uploadMedia(file);
      imageUrls.push(uploaded.url);
    }

    const textMode: EcomTextMode = String(form.get("text_mode") ?? "") === "model" ? "model" : "blank";
    const limit = Number(form.get("limit") ?? 0) || 0;

    const tracker = createBillingUsageTracker();
    const data = await runWithBillingUsage(tracker, () =>
      buildEcomPlan(session.id, {
        platform: platform.id,
        scope: scopeOf(form.get("scope")),
        limit,
        productName,
        audience: String(form.get("audience") ?? ""),
        sellingPoints: String(form.get("selling_points") ?? ""),
        styleNote: String(form.get("style_note") ?? ""),
        requirement,
        textMode,
        imageUrls,
      }),
    );

    if (data.plan.mode === "fallback") {
      await refundToolCharge(charge, "方案回退本地模板").catch(() => undefined);
    } else {
      await settleToolCharge(charge, tracker.summary());
    }
    await linkToolCharge(charge, { refType: "ecom_plan", refId: data.plan.mode });

    const responseData: EcomPlanResponse = charge
      ? {
          ...data,
          billing: { tool: charge.tool, points: charge.points, refunded: charge.refunded },
        }
      : data;
    return Response.json({ code: 0, message: "ok", data: responseData });
  } catch (cause) {
    await refundToolCharge(charge, cause instanceof Error ? cause.message : undefined).catch(
      () => undefined,
    );
    const status = (cause as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: cause instanceof Error ? cause.message : "生成视觉方案失败" },
      { status },
    );
  }
}
