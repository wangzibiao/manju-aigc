import { ProductError, createProduct, listProducts } from "@/server/products";
import { requireProductWorkbench } from "@/server/products-access";

export const dynamic = "force-dynamic";

function fail(cause: unknown) {
  const status = cause instanceof ProductError ? cause.status : 400;
  return Response.json(
    { code: status, message: cause instanceof Error ? cause.message : "操作失败" },
    { status },
  );
}

export async function GET(request: Request) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const url = new URL(request.url);
  try {
    const data = await listProducts(session.id, {
      status: url.searchParams.get("status") ?? undefined,
      keyword: url.searchParams.get("keyword") ?? undefined,
      limit: Number(url.searchParams.get("limit") ?? 0) || undefined,
      offset: Number(url.searchParams.get("offset") ?? 0) || undefined,
    });
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause);
  }
}

export async function POST(request: Request) {
  const session = await requireProductWorkbench(request);
  if (session instanceof Response) return session;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  try {
    const data = await createProduct(session.id, body ?? {});
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return fail(cause);
  }
}
