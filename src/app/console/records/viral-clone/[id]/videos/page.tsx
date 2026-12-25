import { ConsoleShell } from "@/components/layout/console-shell";
import { ViralCloneShotVideos } from "@/components/sites/manju/ViralCloneShotVideos";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return (
    <ConsoleShell tool="records" tab="reverse">
      <ViralCloneShotVideos taskId={Number(id)} />
    </ConsoleShell>
  );
}
