import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";

type EmptyProps = ComponentProps<"div"> & {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
};

function Empty({ icon, title, description, action, className, ...props }: EmptyProps) {
  return (
    <div
      data-slot="empty"
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-[14px] border border-dashed border-hairline bg-surface-muted px-6 py-12 text-center",
        className,
      )}
      {...props}
    >
      {icon && <div className="text-ink-dim">{icon}</div>}
      <div className="space-y-1">
        <p className="text-sm font-medium text-ink-strong">{title}</p>
        {description && (
          <p className="text-[13px] leading-5 text-ink-muted">{description}</p>
        )}
      </div>
      {action}
    </div>
  );
}

export { Empty };
