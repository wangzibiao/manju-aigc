import { seedRecipesFromCode } from "@/server/recipes/store";
import { requirePermission } from "@/server/rbac";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await requirePermission(request, "content:edit");
  if (session instanceof Response) return session;

  try {
    const seeded = await seedRecipesFromCode();
    return Response.json({ code: 0, message: "ok", data: seeded });
  } catch (error) {
    console.error("[recipes] seed failed", error);
    return Response.json(
      { code: 500, message: error instanceof Error ? error.message : "写入配方注册表失败" },
      { status: 500 },
    );
  }
}
