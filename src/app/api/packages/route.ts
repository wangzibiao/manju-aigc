import { publicPackages } from "@/server/packages";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const data = await publicPackages();
    return Response.json({ code: 0, message: "ok", data });
  } catch (cause) {
    return Response.json(
      { code: 502, message: cause instanceof Error ? cause.message : "套餐获取失败" },
      { status: 502 },
    );
  }
}
