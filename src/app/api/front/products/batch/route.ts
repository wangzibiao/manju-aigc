import { requireProductWorkbench } from "@/server/products-access";
import { createProductBatch, getProductBatch } from "@/server/production/product-batch";

export const dynamic = "force-dynamic";

function fail(cause: unknown) {
  const status = (cause as { status?: number }).status ?? 400;
  return Response.json(
    { code: status, message: cause instanceof Error ? cause.message : "批量任务操作失败" },
    { status },
  );
}

export async function GET(request: Request) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const runId = Number(new URL(request.url).searchParams.get("run_id") ?? 0);
  try {
    const batch = await getProductBatch(
      session.id,
      Number.isFinite(runId) && runId > 0 ? runId : null,
    );
    return Response.json({ code: 0, message: "ok", data: { batch } });
  } catch (cause) {
    return fail(cause);
  }
}

export async function POST(request: Request) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  try {
    const batch = await createProductBatch(session.id, body ?? {});
    return Response.json({ code: 0, message: "ok", data: { batch } });
  } catch (cause) {
    return fail(cause);
  }
}
