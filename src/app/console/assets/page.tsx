import { ConsoleShell } from "@/components/layout/console-shell";
import { AssetsCenter } from "@/components/sites/manju/AssetsCenter";

export default function Page() {
  return (
    <ConsoleShell tool="assets">
      <AssetsCenter />
    </ConsoleShell>
  );
}
