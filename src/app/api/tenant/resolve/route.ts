import { resolveTenant } from "@/server/tenants";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const headerHost = request.headers.get("host") ?? "";
  const host = url.searchParams.get("host") || headerHost;

  try {
    const tenant = await resolveTenant(host);
    return Response.json(
      { code: 0, message: "ok", data: { host, tenant } },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { code: 500, message: error instanceof Error ? error.message : "租户解析失败" },
      { status: 500 },
    );
  }
}
