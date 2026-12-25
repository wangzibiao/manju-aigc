import { ConsoleShell } from "@/components/layout/console-shell";
import { ViralCloneKeyframes } from "@/components/sites/manju/ViralCloneKeyframes";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return (
    <ConsoleShell tool="records" tab="reverse">
      <ViralCloneKeyframes taskId={Number(id)} />
    </ConsoleShell>
  );
}
