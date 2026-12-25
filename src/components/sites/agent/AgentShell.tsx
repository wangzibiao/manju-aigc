"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { MobileTabBar } from "@/components/layout/mobile-tab-bar";
import { BrandLogo } from "@/components/sites/manju/BrandLogo";
import { AccountMenu } from "@/components/sites/manju/AccountMenu";
import { ToolFooter } from "@/components/sites/manju/Footers";
import { cn } from "@/lib/utils";

const AGENT_TABS = [
  { href: "/agent", label: "代理总览" },
  { href: "/agent/team", label: "下级代理" },
  { href: "/agent/commission", label: "佣金与提现" },
  { href: "/agent/site", label: "贴牌站点" },
];

function isActive(pathname: string, href: string): boolean {
  return href === "/agent" ? pathname === "/agent" : pathname.startsWith(href);
}

export function AgentShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  return (
    <div className="flex min-h-screen flex-col bg-[var(--tool-bg)] pb-[calc(56px+env(safe-area-inset-bottom))] text-ink lg:pb-0">
      <header className="sticky top-0 z-40 border-b border-hairline bg-surface/95 backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-[1200px] items-center justify-between gap-4 px-4 sm:px-6">
          <BrandLogo tone="light" subtitle="代理中心" />
          <nav className="hidden items-center gap-1 md:flex" aria-label="代理中心导航">
            {AGENT_TABS.map((tab) => (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={isActive(pathname, tab.href) ? "page" : undefined}
                className={cn(
                  "rounded-full px-3.5 py-2 text-[13px] transition",
                  isActive(pathname, tab.href)
                    ? "bg-brand-soft font-medium text-brand-strong"
                    : "text-ink-muted hover:bg-surface-muted hover:text-ink-strong",
                )}
              >
                {tab.label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <Link
              href="/account"
              className="hidden rounded-full border border-hairline px-3.5 py-1.5 text-[13px] text-ink-muted transition hover:border-brand/40 hover:text-brand-strong sm:inline-flex"
            >
              账户中心
            </Link>
            <AccountMenu tone="light" />
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto border-t border-hairline px-3 py-2 md:hidden" aria-label="代理中心导航">
          {AGENT_TABS.map((tab) => (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={isActive(pathname, tab.href) ? "page" : undefined}
              className={cn(
                "shrink-0 rounded-full px-3 py-1.5 text-[12px] transition",
                isActive(pathname, tab.href)
                  ? "bg-brand-soft font-medium text-brand-strong"
                  : "text-ink-muted",
              )}
            >
              {tab.label}
            </Link>
          ))}
        </nav>
      </header>

      <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-6 sm:px-6 sm:py-8">{children}</main>

      <ToolFooter />

      <MobileTabBar active="account" />
    </div>
  );
}
