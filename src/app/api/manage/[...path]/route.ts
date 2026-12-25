import { handleManageRequest } from "@/server/manage";
import { ManageError } from "@/server/manage-shared";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ path?: string[] }> };

async function handle(request: Request, { params }: Params): Promise<Response> {
  const { path } = await params;
  const segments = path ?? [];
  const url = new URL(request.url);
  const target = `/${segments.join("/")}${url.search}`;

  try {
    const data = await handleManageRequest(request, target, request.method);
    return Response.json({ code: 0, message: "ok", data });
  } catch (error) {
    const failure = error instanceof ManageError ? error : null;
    if (!failure) {
      // Drizzle 的报错会带上整段 SQL 参数（含 base64 文件），不能回给前端，
      // 否则顶部提示条会渲染出几 MB 的乱码。
      const detail = error instanceof Error ? error.message.split("\nparams:")[0] : "";
      console.error(`[manage] ${target} ${request.method} failed:`, detail.slice(0, 500));
    }
    return Response.json(
      {
        code: failure?.code ?? 500,
        message: failure?.message ?? "服务器处理失败，请稍后重试",
      },
      { status: failure?.status ?? 500 },
    );
  }
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
