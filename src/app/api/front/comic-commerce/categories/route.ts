import { listComicCategories } from "@/server/comics";

export const dynamic = "force-dynamic";

export async function GET() {
  const data = await listComicCategories();
  return Response.json({ code: 0, message: "ok", data });
}
