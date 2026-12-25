"use client";

import Link from "next/link";

import { cn } from "@/lib/utils";

export type MobileTabKey = "home" | "create" | "records" | "account";

const TABS: { key: MobileTabKey; label: string; glyph: string; href: string }[] = [
  { key: "home", label: "首页", glyph: "⌂", href: "/console/" },
  { key: "create", label: "创作", glyph: "✦", href: "/console/scenarios" },
  { key: "records", label: "记录", glyph: "▤", href: "/console/records" },
  { key: "account", label: "我的", glyph: "◎", href: "/account" },
];

export function MobileTabBar({ active }: { active: MobileTabKey }) {
  return (
    <nav
      aria-label="移动端主导航"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-hairline bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      <div className="mx-auto flex max-w-[520px] items-stretch">
        {TABS.map((item) => {
          const current = active === item.key;
          return (
            <Link
              key={item.key}
              href={item.href}
              aria-current={current ? "page" : undefined}
              className={cn(
                "flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] transition",
                current ? "text-brand" : "text-ink-muted",
              )}
            >
              <span aria-hidden="true" className="text-[16px] leading-none">
                {item.glyph}
              </span>
              {item.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
