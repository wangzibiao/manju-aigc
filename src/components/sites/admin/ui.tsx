"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { DependencyList, ReactNode } from "react";
import { getCachedAdmin } from "@/lib/api/admin";
import { errorMessage } from "@/lib/api/client";
import { normalizeAdminRole, permissionsForRole, type Permission } from "@/lib/permissions";

/** 按当前登录管理员的角色判断是否可展示写操作入口（服务端仍会二次校验）。 */
export function useAdminCan(permission: Permission): boolean {
  const [allowed] = useState<boolean>(() =>
    permissionsForRole(normalizeAdminRole(getCachedAdmin()?.role)).includes(permission),
  );
  return allowed;
}

export const inputClass =
  "h-10 rounded-[10px] border border-[#d3dbe7] bg-white px-3 text-[13px] text-[#101828] shadow-[0_1px_2px_rgba(16,24,40,0.04)] outline-none transition placeholder:text-[#98a2b3] hover:border-[#b9c4d4] focus:border-[#2563eb] focus:ring-4 focus:ring-[#2563eb]/12 disabled:cursor-not-allowed disabled:bg-[#f8fafc] disabled:text-[#98a2b3]";

export const textareaClass =
  "min-h-[84px] rounded-[10px] border border-[#d3dbe7] bg-white px-3 py-2 text-[13px] leading-6 text-[#101828] shadow-[0_1px_2px_rgba(16,24,40,0.04)] outline-none transition placeholder:text-[#98a2b3] hover:border-[#b9c4d4] focus:border-[#2563eb] focus:ring-4 focus:ring-[#2563eb]/12 disabled:cursor-not-allowed disabled:bg-[#f8fafc] disabled:text-[#98a2b3]";

export function AdminButton({
  children,
  variant = "primary",
  size = "md",
  type = "button",
  disabled,
  onClick,
  className = "",
}: {
  children: ReactNode;
  variant?: "primary" | "ghost" | "danger" | "text";
  size?: "sm" | "md";
  type?: "button" | "submit";
  disabled?: boolean;
  onClick?: () => void;
  className?: string;
}) {
  const base =
    "inline-flex items-center justify-center gap-1.5 rounded-[9px] border font-medium transition outline-none focus-visible:ring-4 focus-visible:ring-[#2563eb]/15 disabled:cursor-not-allowed disabled:opacity-50";
  const sizes = size === "sm" ? "h-8 px-3 text-[12px]" : "h-10 px-4 text-[13px]";
  const variants: Record<string, string> = {
    primary:
      "border-[#2563eb] bg-[#2563eb] text-white shadow-[0_1px_2px_rgba(37,99,235,0.25)] hover:border-[#1d4ed8] hover:bg-[#1d4ed8]",
    ghost:
      "border-[#d3dbe7] bg-white text-[#344054] shadow-[0_1px_2px_rgba(16,24,40,0.04)] hover:border-[#b9c4d4] hover:bg-[#f8fafc]",
    danger: "border-transparent bg-transparent text-[#d92d20] hover:bg-[#fef3f2]",
    text: "border-transparent bg-transparent text-[#2563eb] hover:bg-[#eff4ff]",
  };
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className={`${base} ${sizes} ${variants[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

export function AdminPanel({
  title,
  description,
  actions,
  children,
  className = "",
  bodyClassName = "p-5",
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={`overflow-hidden rounded-2xl border border-[#e4e9f2] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04),0_8px_24px_rgba(16,24,40,0.04)] ${className}`}>
      {title || actions ? (
        <header className="flex min-h-[64px] flex-wrap items-center justify-between gap-3 border-b border-[#eef1f6] px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-[#101828]">{title}</h3>
            {description ? <p className="mt-1 max-w-[860px] text-[12px] leading-5 text-[#667085]">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

export function AdminModal({
  open,
  title,
  eyebrow,
  description,
  onClose,
  children,
  footer,
  width = "640px",
}: {
  open: boolean;
  title: ReactNode;
  eyebrow?: ReactNode;
  description?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-[#0f172a]/45 px-4 py-6 backdrop-blur-[2px]">
      <div
        className="flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border border-white/60 bg-white shadow-[0_24px_70px_rgba(15,23,42,0.28)]"
        style={{ maxWidth: width }}
      >
        <header className="flex items-start justify-between gap-4 border-b border-[#eef1f6] px-6 py-4">
          <div className="min-w-0">
            {eyebrow ? <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#98a2b3]">{eyebrow}</p> : null}
            <h3 className="text-[16px] font-semibold tracking-[-0.01em] text-[#101828]">{title}</h3>
            {description ? <p className="mt-1 text-[12px] leading-5 text-[#667085]">{description}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[#98a2b3] transition hover:bg-[#f2f4f7] hover:text-[#344054]"
          >
            ×
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer ? <footer className="flex justify-end gap-2 border-t border-[#eef1f6] bg-[#f8fafc] px-6 py-3.5">{footer}</footer> : null}
      </div>
    </div>
  );
}

export function AdminField({
  label,
  hint,
  children,
  required,
  className = "",
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  required?: boolean;
  className?: string;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1.5 block text-[12.5px] font-medium text-[#344054]">
        {label}
        {required ? <span className="ml-0.5 text-[#d92d20]">*</span> : null}
      </span>
      {children}
      {hint ? <span className="mt-1.5 block text-[12px] leading-5 text-[#7b8698]">{hint}</span> : null}
    </label>
  );
}

export function AdminBadge({ children, tone = "blue" }: { children: ReactNode; tone?: "blue" | "green" | "gray" | "red" | "orange" }) {
  const tones: Record<string, string> = {
    blue: "bg-[#eff4ff] text-[#2563eb]",
    green: "bg-[#ecfdf3] text-[#067647]",
    gray: "bg-[#f2f4f7] text-[#475467]",
    red: "bg-[#fef3f2] text-[#d92d20]",
    orange: "bg-[#fffaeb] text-[#b54708]",
  };
  return (
    <span className={`inline-flex min-h-[22px] items-center rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${tones[tone]}`}>
      {children}
    </span>
  );
}

export type AdminTabItem<T extends string = string> = {
  key: T;
  label: ReactNode;
  badge?: ReactNode;
};

/** 后台页面级标签切换：同一路由下承载多个业务板块。 */
export function AdminTabs<T extends string>({
  tabs,
  value,
  onChange,
  className = "",
}: {
  tabs: AdminTabItem<T>[];
  value: T;
  onChange: (next: T) => void;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      className={`flex flex-wrap items-center gap-2 border-b border-[#e4e9f2] pb-2 ${className}`}
    >
      {tabs.map((tab) => {
        const active = tab.key === value;
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.key)}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-4 text-[13px] font-medium transition ${
              active
                ? "border-[#2563eb] bg-[#eff4ff] text-[#2563eb]"
                : "border-[#e4e9f2] bg-white text-[#475467] hover:bg-[#f8fafc]"
            }`}
          >
            {tab.label}
            {tab.badge !== undefined && tab.badge !== null ? (
              <span
                className={`rounded-full px-1.5 text-[11px] ${
                  active ? "bg-white/80 text-[#2563eb]" : "bg-[#f2f4f7] text-[#667085]"
                }`}
              >
                {tab.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function AdminEmpty({ children = "暂无数据" }: { children?: ReactNode }) {
  return (
    <div className="grid min-h-[140px] place-items-center rounded-xl border border-dashed border-[#e4e9f2] bg-[#fbfcfe] px-4 text-[13px] text-[#7b8698]">
      {children}
    </div>
  );
}

function pageWindow(totalPages: number, page: number): number[] {
  const total = Math.max(1, Number(totalPages || 1));
  const current = Math.min(total, Math.max(1, Number(page || 1)));
  const start = Math.max(1, current - 2);
  const end = Math.min(total, start + 4);
  const pages: number[] = [];
  for (let value = Math.max(1, end - 4); value <= end; value += 1) pages.push(value);
  return pages;
}

export function AdminPagination({
  page,
  totalPages,
  onChange,
}: {
  page: number;
  totalPages: number;
  total?: number;
  onChange: (page: number) => void;
}) {
  if (totalPages <= 1) return null;
  return (
    <div className="mt-4 flex flex-wrap items-center justify-end gap-1.5">
      <AdminButton size="sm" variant="ghost" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        上一页
      </AdminButton>
      {pageWindow(totalPages, page).map((value) => (
        <AdminButton
          key={value}
          size="sm"
          variant={value === page ? "primary" : "ghost"}
          onClick={() => onChange(value)}
        >
          {value}
        </AdminButton>
      ))}
      <AdminButton size="sm" variant="ghost" disabled={page >= totalPages} onClick={() => onChange(page + 1)}>
        下一页
      </AdminButton>
    </div>
  );
}

export function AdminTable({ children, minWidth = 0 }: { children: ReactNode; minWidth?: number }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[13px]" style={minWidth ? { minWidth } : undefined}>
        {children}
      </table>
    </div>
  );
}

export function Th({ children, className = "" }: { children?: ReactNode; className?: string }) {
  return (
    <th className={`whitespace-nowrap border-b border-[#eef1f6] bg-[#f8fafc] px-3.5 py-3 text-left text-[11.5px] font-semibold uppercase tracking-[0.04em] text-[#667085] ${className}`}>
      {children}
    </th>
  );
}

export function Td({ children, className = "" }: { children?: ReactNode; className?: string }) {
  return <td className={`border-b border-[#f1f4f8] px-3.5 py-3 align-middle text-[#1d2939] ${className}`}>{children}</td>;
}

export function useAdminLoad<T>(loader: () => Promise<T>, deps: DependencyList = []) {
  const loaderRef = useRef(loader);
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    loaderRef.current = loader;
  });

  useEffect(() => {
    let cancelled = false;
    Promise.resolve()
      .then(() => loaderRef.current())
      .then((value) => {
        if (cancelled) return;
        setData(value);
        setError("");
      })
      .catch((err) => {
        if (cancelled) return;
        setError(errorMessage(err));
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { data, error, loading, reload, setData };
}

type ToastState = { message: string; tone: "info" | "success" | "error" } | null;

type Notify = (message: string, tone?: "info" | "success" | "error") => void;

const ToastContext = createContext<Notify>(() => undefined);

export function AdminToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState>(null);
  const timerRef = useRef<number | null>(null);

  const notify = useCallback((message: string, tone: "info" | "success" | "error" = "info") => {
    setToast({ message, tone });
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const tones: Record<string, string> = {
    info: "bg-[#0f172a]",
    success: "bg-[#15803d]",
    error: "bg-[#b42318]",
  };

  return (
    <ToastContext.Provider value={notify}>
      {children}
      {toast ? (
        <div className="pointer-events-none fixed inset-x-0 top-6 z-[10000] flex justify-center px-4">
          <div className={`rounded-lg px-4 py-2.5 text-[13px] font-medium text-white shadow-lg ${tones[toast.tone]}`}>
            {toast.message}
          </div>
        </div>
      ) : null}
    </ToastContext.Provider>
  );
}

export function useAdminToast() {
  return useContext(ToastContext);
}

export function confirmAction(message: string): boolean {
  return typeof window !== "undefined" ? window.confirm(message) : false;
}
