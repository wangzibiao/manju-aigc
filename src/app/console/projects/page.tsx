import { ConsoleShell } from "@/components/layout/console-shell";
import { ProjectsLibrary } from "@/components/sites/manju/ProjectsLibrary";

export default function Page() {
  return (
    <ConsoleShell tool="projects">
      <ProjectsLibrary />
    </ConsoleShell>
  );
}
