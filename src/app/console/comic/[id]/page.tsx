import { ConsoleShell } from "@/components/layout/console-shell";
import { ComicWizard } from "@/components/sites/manju/ComicWizard";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const projectId = Number(id);

  return (
    <ConsoleShell mode="comic">
      {Number.isFinite(projectId) && projectId > 0 ? (
        <ComicWizard projectId={projectId} />
      ) : (
        <p className="rounded-[14px] border border-hairline bg-surface px-6 py-16 text-center text-[13px] text-ink-muted">
          模板不存在或已下架。
        </p>
      )}
    </ConsoleShell>
  );
}
