"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { MobileTabBar } from "@/components/layout/mobile-tab-bar";
import { BrandLogo } from "@/components/sites/manju/BrandLogo";
import { AccountMenu } from "@/components/sites/manju/AccountMenu";
import { ToolFooter } from "@/components/sites/manju/Footers";
import { cn } from "@/lib/utils";

const ACCOUNT_TABS = [
  { href: "/account", label: "账户总览" },
  { href: "/notifications", label: "通知中心" },
  { href: "/account/points", label: "点数流水" },
  { href: "/account/orders", label: "订单记录" },
  { href: "/account/coupons", label: "优惠券" },
  { href: "/tickets", label: "客服工单" },
  { href: "/account/invite", label: "邀请中心" },
  { href: "/account/redeem", label: "卡密兑换" },
  { href: "/account/settings", label: "资料与密码" },
];

function isActive(pathname: string, href: string): boolean {
  return href === "/account" ? pathname === "/account" : pathname.startsWith(href);
}

export function AccountShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  return (
    <div className="flex min-h-screen flex-col bg-[var(--tool-bg)] text-ink pb-[calc(56px+env(safe-area-inset-bottom))] lg:pb-0">
      <header className="sticky top-0 z-40 border-b border-hairline bg-surface/95 backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-[1200px] items-center gap-4 px-4 sm:px-6">
          <div className="shrink-0">
            <BrandLogo tone="light" subtitle="账户中心" />
          </div>
          <nav className="hidden min-w-0 flex-1 items-center gap-1 overflow-x-auto md:flex [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="账户中心导航">
            {ACCOUNT_TABS.map((tab) => (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={isActive(pathname, tab.href) ? "page" : undefined}
                className={cn(
                  "shrink-0 whitespace-nowrap rounded-full px-3.5 py-2 text-[13px] transition",
                  isActive(pathname, tab.href)
                    ? "bg-brand-soft font-medium text-brand-strong"
                    : "text-ink-muted hover:bg-surface-muted hover:text-ink-strong",
                )}
              >
                {tab.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex shrink-0 items-center gap-2 md:ml-0">
            <Link
              href="/console"
              className="hidden whitespace-nowrap rounded-full border border-hairline px-3.5 py-1.5 text-[13px] text-ink-muted transition hover:border-brand/40 hover:text-brand-strong sm:inline-flex"
            >
              工作台
            </Link>
            <AccountMenu tone="light" />
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto border-t border-hairline px-3 py-2 md:hidden" aria-label="账户中心导航">
          {ACCOUNT_TABS.map((tab) => (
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
