"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

export type AdminNavItem = { key: string; label: string; subtitle?: string };
export type AdminNavGroup = {
  title: string;
  items: AdminNavItem[];
  collapsible?: boolean;
  defaultOpen?: boolean;
};

type AdminSubNavItem = { key: string; label: string };

type AdminShellProps = {
  brand: {
    name: string;
    subtitle: string;
    logoUrl?: string;
    logoText?: string;
  };
  groups: AdminNavGroup[];
  activeKey: string;
  onSelect: (key: string) => void;
  renderIcon?: (key: string) => ReactNode;
  subNav?: AdminSubNavItem[];
  subActive?: string;
  onSubSelect?: (key: string) => void;
  /** 哪些一级菜单需要展开子导航 */
  subParentKeys?: string[];
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
};

export function AdminShell({
  brand,
  groups,
  activeKey,
  onSelect,
  renderIcon,
  subNav,
  subActive,
  onSubSelect,
  subParentKeys = [],
  title,
  subtitle,
  actions,
  children,
}: AdminShellProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  function isGroupOpen(group: AdminNavGroup): boolean {
    const manual = openGroups[group.title];
    if (manual !== undefined) return manual;
    if (group.defaultOpen) return true;
    return group.collapsible ? group.items.some((item) => item.key === activeKey) : true;
  }

  useEffect(() => {
    if (!sidebarOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSidebarOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [sidebarOpen]);

  return (
    <div className="admin-root min-h-screen bg-[#f3f5f9] text-[#101828]">
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-[260px] flex-col bg-[#0b1220] text-white transition-transform duration-200 lg:translate-x-0",
          sidebarOpen ? "translate-x-0" : "-translate-x-full",
        )}
        aria-label="后台导航"
      >
        <div className="flex h-[72px] items-center justify-between border-b border-white/[0.07] px-5">
          <Link href="/console" className="flex min-w-0 items-center gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-[10px] bg-gradient-to-br from-[#3b82f6] to-[#2563eb] text-[12px] font-black shadow-[0_6px_16px_rgba(37,99,235,0.35)]">
              {brand.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={brand.logoUrl} alt="Logo" className="h-full w-full object-contain" />
              ) : (
                (brand.logoText || "YM").slice(0, 2)
              )}
            </span>
            <span className="min-w-0">
              <strong className="block truncate text-[13.5px] font-semibold tracking-[-0.01em]">{brand.name}</strong>
              <span className="mt-0.5 block truncate text-[11px] text-white/45">{brand.subtitle}</span>
            </span>
          </Link>
          <button
            type="button"
            className="grid h-8 w-8 place-items-center rounded-lg text-white/60 transition hover:bg-white/10 hover:text-white lg:hidden"
            onClick={() => setSidebarOpen(false)}
            aria-label="关闭菜单"
          >
            ×
          </button>
        </div>

        <nav className="min-h-0 flex-1 overflow-y-auto px-3 py-5">
          {groups.map((group) => {
            const open = isGroupOpen(group);
            return (
              <div key={group.title} className="mb-6 last:mb-0">
                {group.collapsible ? (
                  <button
                    type="button"
                    onClick={() =>
                      setOpenGroups((prev) => ({
                        ...prev,
                        [group.title]: !open,
                      }))
                    }
                    aria-expanded={open}
                    className="mb-2 flex w-full items-center justify-between rounded-md px-3 py-1 text-[10.5px] font-semibold tracking-[0.14em] text-white/35 uppercase transition hover:text-white/70"
                  >
                    <span>{group.title}</span>
                    <span className="flex items-center gap-1.5 tracking-normal">
                      <span className="text-[10px] text-white/25">{group.items.length}</span>
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className={cn("h-3 w-3 transition-transform", open ? "rotate-180" : "")}
                        aria-hidden="true"
                      >
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                    </span>
                  </button>
                ) : (
                  <p className="mb-2 px-3 text-[10.5px] font-semibold tracking-[0.14em] text-white/35 uppercase">
                    {group.title}
                  </p>
                )}
                {open ? (
                  <div className="grid gap-0.5">
                    {group.items.map((item) => {
                      const active = item.key === activeKey;
                      const showSub = active && subParentKeys.includes(item.key) && subNav?.length;
                      return (
                        <div key={item.key}>
                          <button
                            type="button"
                            onClick={() => {
                              onSelect(item.key);
                              setSidebarOpen(false);
                            }}
                            aria-current={active ? "page" : undefined}
                            className={cn(
                              "flex w-full items-center gap-2.5 rounded-[9px] px-3 text-left text-[13px] font-medium transition",
                              item.subtitle ? "min-h-9 py-1.5" : "h-9",
                              active
                                ? "bg-[#2563eb] text-white shadow-[0_6px_16px_rgba(37,99,235,0.35)]"
                                : "text-white/65 hover:bg-white/[0.07] hover:text-white",
                            )}
                          >
                            {renderIcon?.(item.key)}
                            <span className="min-w-0 flex-1">
                              <span className="block truncate">{item.label}</span>
                              {item.subtitle ? (
                                <span
                                  className={cn(
                                    "mt-0.5 block truncate text-[10.5px] font-normal",
                                    active ? "text-white/75" : "text-white/40",
                                  )}
                                >
                                  {item.subtitle}
                                </span>
                              ) : null}
                            </span>
                          </button>
                          {showSub ? (
                            <div className="mt-1 ml-4 grid gap-0.5 border-l border-white/10 pl-3">
                              {subNav?.map((sub) => (
                                <button
                                  key={sub.key}
                                  type="button"
                                  onClick={() => onSubSelect?.(sub.key)}
                                  className={cn(
                                    "rounded-md px-2 py-1.5 text-left text-[12px] transition",
                                    subActive === sub.key
                                      ? "bg-white/10 text-white"
                                      : "text-white/50 hover:bg-white/[0.07] hover:text-white",
                                  )}
                                >
                                  {sub.label}
                                </button>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </nav>

        <div className="border-t border-white/[0.07] px-4 py-3.5">
          <Link
            href="/console"
            className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[12px] text-white/55 transition hover:bg-white/[0.07] hover:text-white"
          >
            <span className="grid h-6 w-6 place-items-center rounded-md bg-white/10">↗</span>
            返回前台
          </Link>
        </div>
      </aside>

      {sidebarOpen ? (
        <div
          className="fixed inset-0 z-30 bg-[#0f172a]/50 backdrop-blur-[1px] lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      ) : null}

      <div className="lg:pl-[260px]">
        <header className="sticky top-0 z-20 border-b border-[#e4e9f2] bg-white/85 backdrop-blur-md">
          <div className="mx-auto flex min-h-[64px] w-full max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-7">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-[9px] border border-[#d3dbe7] bg-white text-[#475467] transition hover:bg-[#f8fafc] lg:hidden"
                onClick={() => setSidebarOpen(true)}
                aria-label="打开菜单"
              >
                ☰
              </button>
              <div className="min-w-0">
                <h1 className="truncate text-[16px] font-semibold tracking-[-0.01em] text-[#101828]">{title}</h1>
                {subtitle ? (
                  <p className="mt-0.5 truncate text-[12px] text-[#7b8698]">{subtitle}</p>
                ) : null}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">{actions}</div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1600px] px-4 py-5 md:px-7 md:py-6">{children}</main>
      </div>
    </div>
  );
}
