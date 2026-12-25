import { listPublishedTemplates } from "@/server/content-templates";

export const dynamic = "force-dynamic";

export async function GET() {
  const items = await listPublishedTemplates(24);
  return Response.json({
    code: 0,
    message: "ok",
    data: items.map((item) => ({
      id: item.id,
      title: item.title,
      subtitle: item.subtitle,
      category: item.category,
      coverUrl: item.coverUrl,
      remoteProjectId: item.remoteProjectId,
      sort: item.sort,
    })),
  });
}
