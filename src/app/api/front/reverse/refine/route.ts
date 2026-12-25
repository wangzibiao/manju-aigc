import { getSessionUser, unauthorized } from "@/server/auth";
import { resolveToolBilling } from "@/server/billing-points";
import { getReverseTask, refineReverseTask } from "@/server/creations";
import {
  chargeTool,
  linkToolCharge,
  refundToolCharge,
  settleToolCharge,
  type ToolCharge,
} from "@/server/tool-billing";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const body = (await request.json().catch(() => null)) as
    | {
        task_id?: number;
        prompt?: string;
        negative_prompt?: string;
        analysis?: Record<string, unknown>;
      }
    | null;
  if (!body) return Response.json({ code: 400, message: "请求体格式错误" }, { status: 400 });

  const taskId = Number(body.task_id);
  if (!Number.isInteger(taskId) || taskId <= 0) {
    return Response.json({ code: 400, message: "解析记录不存在" }, { status: 400 });
  }

  let charge: ToolCharge | null = null;

  try {
    await getReverseTask(session.id, taskId);
    const billing = await resolveToolBilling("refine", { remark: "提示词优化" });
    charge = await chargeTool({
      userId: session.id,
      billing,
      refType: "reverse_task",
      refId: String(taskId),
    });
    const data = await refineReverseTask(session.id, {
      taskId,
      prompt: body.prompt ?? "",
      negativePrompt: body.negative_prompt,
      analysis: body.analysis,
    });
    await settleToolCharge(charge);
    await linkToolCharge(charge, { refType: "reverse_task", refId: String(data.task_id) });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    await refundToolCharge(charge, cause instanceof Error ? cause.message : undefined).catch(
      () => undefined,
    );
    const status = (cause as { status?: number }).status ?? 400;
    return Response.json(
      { code: status, message: cause instanceof Error ? cause.message : "保存失败" },
      { status },
    );
  }
}
