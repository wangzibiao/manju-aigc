import { ConsoleShell } from "@/components/layout/console-shell";
import { ViralCloneAssembly } from "@/components/sites/manju/ViralCloneAssembly";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return (
    <ConsoleShell tool="records" tab="reverse">
      <ViralCloneAssembly taskId={Number(id)} />
    </ConsoleShell>
  );
}
