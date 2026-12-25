import {
  ProductError,
  removeProductAsset,
  updateProductAsset,
} from "@/server/products";
import { requireProductWorkbench } from "@/server/products-access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; assetId: string }> };

function fail(cause: unknown) {
  const status = cause instanceof ProductError ? cause.status : 400;
  return Response.json(
    { code: status, message: cause instanceof Error ? cause.message : "操作失败" },
    { status },
  );
}

export async function PATCH(request: Request, { params }: Params) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const { id, assetId } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  try {
    const data = await updateProductAsset(session.id, Number(id), Number(assetId), body ?? {});
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const { id, assetId } = await params;
  try {
    const data = await removeProductAsset(session.id, Number(id), Number(assetId));
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause);
  }
}
