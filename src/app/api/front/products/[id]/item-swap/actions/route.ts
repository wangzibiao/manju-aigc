import { requireProductWorkbench } from "@/server/products-access";
import {
  generateItemSwapCandidates,
  refreshItemSwap,
  selectItemSwapCandidate,
} from "@/server/production/item-swap";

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
  const action = typeof body?.action === "string" ? body.action : "generate";
  if (!Number.isFinite(runId) || runId <= 0) {
    return Response.json({ code: 400, message: "缺少替换方案标识" }, { status: 400 });
  }

  try {
    if (action === "refresh") {
      const run = await refreshItemSwap(session.id, productId, runId);
      return Response.json({ code: 0, message: "ok", data: { run } });
    }
    if (action === "select") {
      const taskId = Number(body?.task_id);
      if (!Number.isFinite(taskId) || taskId <= 0) {
        return Response.json({ code: 400, message: "缺少候选任务 ID" }, { status: 400 });
      }
      const run = await selectItemSwapCandidate(session.id, productId, {
        run_id: runId,
        task_id: Math.trunc(taskId),
      });
      return Response.json({ code: 0, message: "ok", data: { run } });
    }
    const run = await generateItemSwapCandidates(session.id, productId, {
      run_id: runId,
      count: Number(body?.count) || 2,
      force: body?.force === true,
    });
    return Response.json({ code: 0, message: "ok", data: { run } });
  } catch (cause) {
    return fail(cause);
  }
}
