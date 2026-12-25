import { ConsoleShell } from "@/components/layout/console-shell";
import { RecordsPanel } from "@/components/sites/manju/RecordsCenter";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    type?: string;
    status?: string;
    operation?: string;
    generation_type?: string;
    keyword?: string;
    page?: string;
  }>;
}) {
  const params = await searchParams;
  const tab = params.type === "generation" ? "generation" : "reverse";

  return (
    <ConsoleShell tool="records" tab={tab}>
      <RecordsPanel
        initialTab={tab}
        initialStatus={params.status}
        initialOperation={params.operation}
        initialGenerationType={params.generation_type}
        initialKeyword={params.keyword}
        initialPage={Number(params.page) || 1}
      />
    </ConsoleShell>
  );
}
