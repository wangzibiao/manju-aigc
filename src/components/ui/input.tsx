"use client";

import { forwardRef, type InputHTMLAttributes } from "react";

import { cn } from "@/lib/utils";

type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  inputSize?: "sm" | "md";
};

const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, type = "text", inputSize = "md", ...props },
  ref,
) {
  return (
    <input
      ref={ref}
      type={type}
      data-slot="input"
      className={cn(
        "w-full rounded-[10px] border border-hairline bg-surface px-3 text-ink-strong transition-colors outline-none",
        "placeholder:text-ink-dim",
        "hover:border-ink-dim/60",
        "focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/20",
        "disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:text-ink-muted",
        "aria-invalid:border-danger aria-invalid:ring-2 aria-invalid:ring-danger/15",
        inputSize === "sm" ? "h-9 text-[13px]" : "h-11 text-sm",
        className,
      )}
      {...props}
    />
  );
});

export { Input };
