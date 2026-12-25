import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

type AppShellProps = {
  header?: ReactNode;
  footer?: ReactNode;
  /** 悬浮层：返回顶部、客服入口等 */
  floating?: ReactNode;
  className?: string;
  children: ReactNode;
};

/** 营销页通用壳层：页头 + 内容 + 页脚 + 悬浮层 */
export function AppShell({ header, footer, floating, className, children }: AppShellProps) {
  return (
    <div className={cn("flex min-h-screen flex-col", className)}>
      {header}
      {children}
      {footer}
      {floating}
    </div>
  );
}
