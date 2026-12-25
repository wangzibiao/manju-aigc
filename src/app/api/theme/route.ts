import { resolveTheme } from "@/server/site-theme";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  try {
    const theme = await resolveTheme({
      visitorId: (url.searchParams.get("visitor") ?? "").slice(0, 64),
      agentId: (url.searchParams.get("agent") ?? "").trim().slice(0, 64),
    });
    return Response.json(
      { code: 0, message: "ok", data: { theme } },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { code: 500, message: error instanceof Error ? error.message : "主题读取失败" },
      { status: 500 },
    );
  }
}
