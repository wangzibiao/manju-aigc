import { ConsoleShell } from "@/components/layout/console-shell";
import { RecordsPanel } from "@/components/sites/manju/RecordsCenter";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string;
    generation_type?: string;
    keyword?: string;
    page?: string;
  }>;
}) {
  const params = await searchParams;

  return (
    <ConsoleShell tool="records" tab="generation">
      <RecordsPanel
        initialTab="generation"
        initialStatus={params.status}
        initialGenerationType={params.generation_type}
        initialKeyword={params.keyword}
        initialPage={Number(params.page) || 1}
      />
    </ConsoleShell>
  );
}
