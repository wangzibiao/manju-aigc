import { ConsoleShell } from "@/components/layout/console-shell";
import { ViralCloneRecipe } from "@/components/sites/manju/ViralCloneRecipe";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return (
    <ConsoleShell tool="records" tab="reverse">
      <ViralCloneRecipe taskId={Number(id)} />
    </ConsoleShell>
  );
}
