import {
  ProductError,
  deleteProduct,
  getProduct,
  updateProduct,
} from "@/server/products";
import { requireProductWorkbench } from "@/server/products-access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function fail(cause: unknown) {
  const status = cause instanceof ProductError ? cause.status : 400;
  return Response.json(
    { code: status, message: cause instanceof Error ? cause.message : "操作失败" },
    { status },
  );
}

export async function GET(request: Request, { params }: Params) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const { id } = await params;
  try {
    const data = await getProduct(session.id, Number(id));
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause);
  }
}

export async function PATCH(request: Request, { params }: Params) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  try {
    const data = await updateProduct(session.id, Number(id), body ?? {});
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const { id } = await params;
  try {
    const data = await deleteProduct(session.id, Number(id));
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause);
  }
}
