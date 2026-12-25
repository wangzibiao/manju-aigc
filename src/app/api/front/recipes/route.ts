import { listRecipes } from "@/server/recipes/store";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json({ code: 0, message: "ok", data: { items: await listRecipes() } });
  } catch (error) {
    console.error("[recipes] list failed", error);
    return Response.json({ code: 500, message: "读取配方注册表失败" }, { status: 500 });
  }
}
