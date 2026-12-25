import { ConsoleShell } from "@/components/layout/console-shell";
import { ViralCloneAudio } from "@/components/sites/manju/ViralCloneAudio";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return (
    <ConsoleShell tool="records" tab="reverse">
      <ViralCloneAudio taskId={Number(id)} />
    </ConsoleShell>
  );
}
