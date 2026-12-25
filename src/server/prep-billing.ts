import { resolveToolBilling } from "@/server/billing-points";
import { createBillingUsageTracker, runWithBillingUsage } from "@/server/billing-usage";
import {
  chargeTool,
  linkToolCharge,
  refundToolCharge,
  settleToolCharge,
  type ToolCharge,
} from "@/server/tool-billing";

export type PrepBillingInput<T> = {
  userId: number;
  tool: "ecom_plan" | "vision_analyze" | "copy_generate";
  remark?: string;
  refType?: string;
  refId?: string;
  /** 结果回退本地模板等未使用模型结果时整单退回。 */
  refundIf?: (result: T) => boolean;
  /** 业务创建完成后回填流水关联对象。 */
  link?: (result: T) => { refType: string; refId: string } | null;
};

/**
 * 生产线准备步骤单独计费：预扣 -> 执行 -> 按实际调用结算。
 * 没有成功模型调用、显式回退或执行异常时全额退回；外层已打包计费的入口不要重复包裹。
 */
export async function runWithPrepBilling<T>(
  input: PrepBillingInput<T>,
  run: () => Promise<T>,
): Promise<{ result: T; charge: ToolCharge | null }> {
  const billing = await resolveToolBilling(input.tool, { remark: input.remark });
  const charge = await chargeTool({
    userId: input.userId,
    billing,
    refType: input.refType,
    refId: input.refId,
  });
  const tracker = createBillingUsageTracker();
  let result: T;
  try {
    result = await runWithBillingUsage(tracker, run);
  } catch (cause) {
    await refundToolCharge(charge, cause instanceof Error ? cause.message : "准备步骤失败").catch(
      () => undefined,
    );
    throw cause;
  }

  if (charge) {
    const fallback = input.refundIf?.(result) ?? false;
    if (!tracker.hasCalls || fallback) {
      await refundToolCharge(charge, fallback ? "模型未生效，已回退本地模板" : "未产生模型调用");
    } else {
      await settleToolCharge(charge, tracker.summary());
    }
    const target = input.link?.(result) ?? null;
    if (target) await linkToolCharge(charge, target);
  }

  return { result, charge };
}
