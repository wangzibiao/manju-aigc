import { ConsoleShell } from "@/components/layout/console-shell";
import { ViralCloneEditor } from "@/components/sites/manju/ViralCloneEditor";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return (
    <ConsoleShell tool="records" tab="reverse">
      <ViralCloneEditor taskId={Number(id)} />
    </ConsoleShell>
  );
}
