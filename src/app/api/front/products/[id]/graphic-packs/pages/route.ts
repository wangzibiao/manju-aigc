import { requireProductWorkbench } from "@/server/products-access";
import { runWithPrepBilling } from "@/server/prep-billing";
import {
  generateGraphicPage,
  markGraphicPackReady,
  renderGraphicPack,
  runGraphicPageQa,
  selectGraphicCandidate,
  updateGraphicArticle,
  updateGraphicPageContent,
  waiveGraphicPageQa,
} from "@/server/production/graphic-packs";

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
  const pageKey = typeof body?.page_key === "string" ? body.page_key.trim() : "";
  const action = typeof body?.action === "string" ? body.action : "generate";
  const needsPage = !["ready", "render", "article"].includes(action);
  if (!Number.isFinite(runId) || runId <= 0 || (needsPage && !pageKey)) {
    return Response.json({ code: 400, message: "缺少方案或卡片标识" }, { status: 400 });
  }

  try {
    if (action === "qa") {
      const { result: data } = await runWithPrepBilling(
        {
          userId: session.id,
          tool: "vision_analyze",
          remark: "图文包 · 自动质检",
          refType: "production_run",
          refId: `${runId}:${pageKey}`,
        },
        () => runGraphicPageQa(session.id, productId, { run_id: runId, page_key: pageKey }),
      );
      return Response.json({ code: 0, message: "ok", data });
    }
    if (action === "waive") {
      const data = await waiveGraphicPageQa(session.id, productId, {
        run_id: runId,
        page_key: pageKey,
        reason: typeof body?.reason === "string" ? body.reason : "",
      });
      return Response.json({ code: 0, message: "ok", data });
    }
    if (action === "update") {
      const pack = await updateGraphicPageContent(session.id, productId, {
        run_id: runId,
        page_key: pageKey,
        headline: body?.headline,
        bullets: body?.bullets,
        note: body?.note,
      });
      return Response.json({ code: 0, message: "ok", data: { pack } });
    }
    if (action === "article") {
      const pack = await updateGraphicArticle(session.id, productId, {
        run_id: runId,
        title: body?.title,
        hook: body?.hook,
        body: body?.body,
        tags: body?.tags,
        cta: body?.cta,
      });
      return Response.json({ code: 0, message: "ok", data: { pack } });
    }
    if (action === "render") {
      const pack = await renderGraphicPack(session.id, productId, { run_id: runId });
      return Response.json({ code: 0, message: "ok", data: { pack } });
    }
    if (action === "ready") {
      const deliverable = await markGraphicPackReady(session.id, productId, runId);
      return Response.json({ code: 0, message: "ok", data: { deliverable } });
    }
    if (action === "select") {
      const taskId = Number(body?.task_id);
      if (!Number.isFinite(taskId) || taskId <= 0) {
        return Response.json({ code: 400, message: "缺少候选任务 ID" }, { status: 400 });
      }
      const pack = await selectGraphicCandidate(session.id, productId, {
        run_id: runId,
        page_key: pageKey,
        task_id: Math.trunc(taskId),
      });
      return Response.json({ code: 0, message: "ok", data: { pack } });
    }
    const data = await generateGraphicPage(session.id, productId, {
      run_id: runId,
      page_key: pageKey,
      force: body?.force === true,
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause);
  }
}
