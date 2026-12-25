import { ConsoleShell } from "@/components/layout/console-shell";
import { ScenarioWorkbench } from "@/components/sites/manju/ScenarioWorkbench";

export default async function Page({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return (
    <ConsoleShell tool="scenarios">
      <ScenarioWorkbench slug={slug} />
    </ConsoleShell>
  );
}
