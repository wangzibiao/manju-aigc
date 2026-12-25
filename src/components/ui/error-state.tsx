"use client";

import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type ErrorStateProps = {
  title?: string;
  description?: string;
  onRetry?: () => void;
  retrying?: boolean;
  action?: ReactNode;
  className?: string;
};

/** 异步区域统一错误态：说明 + 可选重试 */
function ErrorState({
  title = "加载失败",
  description = "网络或服务异常，请稍后重试。",
  onRetry,
  retrying = false,
  action,
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      data-slot="error-state"
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-[14px] border border-dashed border-danger/30 bg-danger-soft/40 px-6 py-10 text-center",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="grid h-9 w-9 place-items-center rounded-full bg-surface text-[15px] font-semibold text-danger shadow-card"
      >
        !
      </span>
      <div className="space-y-1">
        <p className="text-sm font-medium text-ink-strong">{title}</p>
        <p className="text-[13px] leading-5 text-ink-muted">{description}</p>
      </div>
      {onRetry || action ? (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {onRetry ? (
            <Button type="button" variant="soft" size="md" onClick={onRetry} disabled={retrying}>
              {retrying ? "重试中…" : "重试"}
            </Button>
          ) : null}
          {action}
        </div>
      ) : null}
    </div>
  );
}

export { ErrorState };
