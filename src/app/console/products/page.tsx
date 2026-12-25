import { ConsoleShell } from "@/components/layout/console-shell";
import { ProductWorkbench } from "@/components/sites/manju/ProductWorkbench";

export default function Page() {
  return (
    <ConsoleShell tool="products">
      <ProductWorkbench />
    </ConsoleShell>
  );
}
