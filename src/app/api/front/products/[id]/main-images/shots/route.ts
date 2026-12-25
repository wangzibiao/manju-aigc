import { requireProductWorkbench } from "@/server/products-access";
import { runWithPrepBilling } from "@/server/prep-billing";
import {
  markProductionReady,
  runProductionQa,
  syncMainImageDeliverable,
  waiveProductionQa,
} from "@/server/production/image-qa";
import {
  cropMainImageShot,
  generateMainImageShot,
  screenMainImageShot,
  selectMainImageCandidate,
} from "@/server/production/main-images";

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
  const shotKey = typeof body?.shot_key === "string" ? body.shot_key.trim() : "";
  const action = typeof body?.action === "string" ? body.action : "generate";
  if (!Number.isFinite(runId) || runId <= 0 || (!shotKey && action !== "ready")) {
    return Response.json({ code: 400, message: "缺少方案或镜头标识" }, { status: 400 });
  }

  try {
    if (action === "qa") {
      const { result: data } = await runWithPrepBilling(
        {
          userId: session.id,
          tool: "vision_analyze",
          remark: "主图 · 自动质检",
          refType: "production_run",
          refId: `${runId}:${shotKey}`,
        },
        () =>
          runProductionQa(session.id, productId, "main", {
            run_id: runId,
            key: shotKey,
          }),
      );
      return Response.json({ code: 0, message: "ok", data });
    }
    if (action === "waive") {
      const data = await waiveProductionQa(session.id, productId, "main", {
        run_id: runId,
        key: shotKey,
        reason: typeof body?.reason === "string" ? body.reason : "",
      });
      return Response.json({ code: 0, message: "ok", data });
    }
    if (action === "ready") {
      const deliverable = await markProductionReady(session.id, "main", runId);
      return Response.json({ code: 0, message: "ok", data: { deliverable } });
    }
    if (action === "screen") {
      const { result: suite } = await runWithPrepBilling(
        {
          userId: session.id,
          tool: "vision_analyze",
          remark: "主图 · 一致性筛选",
          refType: "production_run",
          refId: `${runId}:${shotKey}`,
        },
        () => screenMainImageShot(session.id, productId, { run_id: runId, shot_key: shotKey }),
      );
      return Response.json({ code: 0, message: "ok", data: { suite } });
    }
    if (action === "crop") {
      const suite = await cropMainImageShot(session.id, productId, {
        run_id: runId,
        shot_key: shotKey,
        ratios: body?.ratios,
      });
      const deliverable = await syncMainImageDeliverable(session.id, suite);
      return Response.json({ code: 0, message: "ok", data: { suite, deliverable } });
    }
    if (action === "select") {
      const taskId = Number(body?.task_id);
      if (!Number.isFinite(taskId) || taskId <= 0) {
        return Response.json({ code: 400, message: "缺少候选任务 ID" }, { status: 400 });
      }
      const suite = await selectMainImageCandidate(session.id, productId, {
        run_id: runId,
        shot_key: shotKey,
        task_id: Math.trunc(taskId),
      });
      return Response.json({ code: 0, message: "ok", data: { suite } });
    }
    const data = await generateMainImageShot(session.id, productId, {
      run_id: runId,
      shot_key: shotKey,
      force: body?.force === true,
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause);
  }
}
