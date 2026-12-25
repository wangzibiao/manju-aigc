"use client";

import Link from "next/link";
import { useState } from "react";
import { AccountMenu } from "./AccountMenu";
import { BrandLogo } from "./BrandLogo";

const links = [{ label: "内容广场", href: "/" }];

export function ToolHeader() {
  const [open, setOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-[#e9edf3] bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-3 px-4 sm:px-5">
        <BrandLogo tone="light" subtitle="一站式 AI 内容创作平台" />

        <nav className="hidden items-center gap-6 text-[14px] text-[#4b5565] lg:flex">
          {links.map((item) => (
            <Link key={item.label} href={item.href} className="whitespace-nowrap transition hover:text-brand-strong">
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <AccountMenu />
          <button
            type="button"
            aria-label="打开菜单"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="flex h-9 w-9 shrink-0 flex-col items-center justify-center gap-1.5 rounded-md border border-[#d9e0ea] lg:hidden"
          >
            <span className="h-px w-5 bg-[#364152]" />
            <span className="h-px w-5 bg-[#364152]" />
          </button>
        </div>
      </div>

      {open ? (
        <div className="border-t border-[#e9edf3] bg-white px-4 py-4 sm:px-5 lg:hidden">
          <div className="grid gap-3 text-[14px] text-[#4b5565]">
            {links.map((item) => (
              <Link key={item.label} href={item.href} onClick={() => setOpen(false)} className="py-1">
                {item.label}
              </Link>
            ))}
            <Link
              href="/console"
              onClick={() => setOpen(false)}
              className="mt-1 inline-flex items-center justify-center rounded-[9px] bg-brand px-4 py-2.5 text-[14px] font-medium text-white"
            >
              进入工作台
            </Link>
          </div>
        </div>
      ) : null}
    </header>
  );
}
