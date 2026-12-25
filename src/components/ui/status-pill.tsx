import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

type Tone = "neutral" | "brand" | "ai" | "info" | "success" | "warning" | "danger";

type StatusPillProps = ComponentProps<"span"> & {
  tone?: Tone;
};

const TONES: Record<Tone, string> = {
  neutral: "bg-surface-sunken text-ink-muted",
  brand: "bg-brand-soft text-brand-strong",
  ai: "bg-ai-soft text-ai",
  info: "bg-info-soft text-info",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
};

function StatusPill({ tone = "neutral", className, children, ...props }: StatusPillProps) {
  return (
    <span
      data-slot="status-pill"
      className={cn(
        "inline-flex h-6 items-center gap-1 rounded-full px-2 text-xs font-medium whitespace-nowrap",
        TONES[tone],
        className,
      )}
      {...props}
    >
      {children}
    </span>
  );
}

export { StatusPill };
export type { Tone as StatusTone };
