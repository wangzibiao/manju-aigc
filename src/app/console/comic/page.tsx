import { ConsoleShell } from "@/components/layout/console-shell";
import { ComicCatalog } from "@/components/sites/manju/ComicCatalog";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  const params = await searchParams;
  const category = Number(params.category) || undefined;

  return (
    <ConsoleShell mode="comic">
      <ComicCatalog key={category ?? "styles"} initialCategory={category} />
    </ConsoleShell>
  );
}
