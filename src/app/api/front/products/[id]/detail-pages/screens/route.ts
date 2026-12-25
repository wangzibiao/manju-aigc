import { requireProductWorkbench } from "@/server/products-access";
import { runWithPrepBilling } from "@/server/prep-billing";
import {
  generateDetailScreen,
  moveDetailScreen,
  selectDetailCandidate,
  updateDetailScreenContent,
} from "@/server/production/detail-pages";
import {
  markProductionReady,
  runProductionQa,
  waiveProductionQa,
} from "@/server/production/image-qa";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function fail(cause: unknown) {
  const status = (cause as { status?: number }).status ?? 400;
  return Response.json(
    { code: status, message: cause instanceof Error ? cause.message : "操作失败" },
    { status },
  );
}

export async function POST(request: Request, { params }: Params) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const { id } = await params;
  const productId = Number(id);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const runId = Number(body?.run_id);
  const screenKey = typeof body?.screen_key === "string" ? body.screen_key.trim() : "";
  const action = typeof body?.action === "string" ? body.action : "generate";
  if (!Number.isFinite(runId) || runId <= 0 || (!screenKey && action !== "ready")) {
    return Response.json({ code: 400, message: "缺少方案或屏幕标识" }, { status: 400 });
  }

  try {
    if (action === "qa") {
      const { result: data } = await runWithPrepBilling(
        {
          userId: session.id,
          tool: "vision_analyze",
          remark: "详情页 · 自动质检",
          refType: "production_run",
          refId: `${runId}:${screenKey}`,
        },
        () =>
          runProductionQa(session.id, productId, "detail", {
            run_id: runId,
            key: screenKey,
          }),
      );
      return Response.json({ code: 0, message: "ok", data });
    }
    if (action === "waive") {
      const data = await waiveProductionQa(session.id, productId, "detail", {
        run_id: runId,
        key: screenKey,
        reason: typeof body?.reason === "string" ? body.reason : "",
      });
      return Response.json({ code: 0, message: "ok", data });
    }
    if (action === "ready") {
      const deliverable = await markProductionReady(session.id, "detail", runId);
      return Response.json({ code: 0, message: "ok", data: { deliverable } });
    }
    if (action === "update") {
      const page = await updateDetailScreenContent(session.id, productId, {
        run_id: runId,
        screen_key: screenKey,
        headline: body?.headline,
        bullets: body?.bullets,
        rows: body?.rows,
        note: body?.note,
      });
      return Response.json({ code: 0, message: "ok", data: { page } });
    }
    if (action === "move") {
      const direction = body?.direction === "up" ? "up" : "down";
      const page = await moveDetailScreen(session.id, productId, {
        run_id: runId,
        screen_key: screenKey,
        direction,
      });
      return Response.json({ code: 0, message: "ok", data: { page } });
    }
    if (action === "select") {
      const taskId = Number(body?.task_id);
      if (!Number.isFinite(taskId) || taskId <= 0) {
        return Response.json({ code: 400, message: "缺少候选任务 ID" }, { status: 400 });
      }
      const page = await selectDetailCandidate(session.id, productId, {
        run_id: runId,
        screen_key: screenKey,
        task_id: Math.trunc(taskId),
      });
      return Response.json({ code: 0, message: "ok", data: { page } });
    }
    const data = await generateDetailScreen(session.id, productId, {
      run_id: runId,
      screen_key: screenKey,
      force: body?.force === true,
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause);
  }
}
