import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div aria-busy="true" className="grid min-h-[60vh] place-items-center px-5 py-16">
      <div className="flex flex-col items-center gap-3">
        <Skeleton className="h-11 w-11 rounded-full" />
        <p className="text-[13px] text-ink-muted">加载中…</p>
        <span className="sr-only">正在加载页面内容</span>
      </div>
    </div>
  );
}
