"use client";

import Link from "next/link";
import { useState } from "react";
import { AccountMenu } from "./AccountMenu";
import { BrandLogo } from "./BrandLogo";
import { homeNav } from "./data";

export function DarkHeader() {
  const [open, setOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-[var(--home-line)] bg-[rgba(9,8,22,0.82)] backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-[1480px] items-center justify-between gap-3 px-4 sm:px-5">
        <BrandLogo />

        <nav className="hidden items-center gap-5 text-[13px] text-[#cfc5e6] xl:flex">
          {homeNav.map((item) => (
            <Link key={item.label} href={item.href} className="whitespace-nowrap transition hover:text-white">
              {item.label}
            </Link>
          ))}
          <Link
            href="/console/"
            className="flex items-center gap-1.5 whitespace-nowrap transition hover:text-white"
          >
            电商图设计<span className="text-[#b9b0cf]">·</span>无需抽卡
            <span className="rounded bg-[#d946ef] px-1 py-0.5 text-[10px] font-semibold text-white">新</span>
          </Link>
          <Link href="/console/" className="flex items-center gap-1.5 whitespace-nowrap transition hover:text-white">
            混剪视频
            <span className="rounded bg-[#2f6bff] px-1 py-0.5 text-[10px] font-semibold text-white">新</span>
          </Link>
        </nav>

        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <AccountMenu tone="dark" />
          <Link
            href="/console/"
            className="hidden whitespace-nowrap rounded-full bg-[linear-gradient(100deg,#ff8a2b,#fb4512)] px-4 py-2 text-[13px] font-medium text-white shadow-[0_8px_24px_rgba(251,69,18,0.32)] transition hover:brightness-110 sm:inline-flex"
          >
            进入工作台
          </Link>
          <button
            type="button"
            aria-label="打开菜单"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="flex h-9 w-9 shrink-0 flex-col items-center justify-center gap-1.5 rounded-md border border-[var(--home-line)] xl:hidden"
          >
            <span className="h-px w-5 bg-white" />
            <span className="h-px w-5 bg-white" />
          </button>
        </div>
      </div>

      {open ? (
        <div className="border-t border-[var(--home-line)] bg-[#0d0b1e] px-4 py-4 sm:px-5 xl:hidden">
          <div className="grid grid-cols-2 gap-3 text-[13px] text-[#cfc5e6]">
            {homeNav.map((item) => (
              <Link key={item.label} href={item.href} onClick={() => setOpen(false)}>
                {item.label}
              </Link>
            ))}
            <Link href="/console/" onClick={() => setOpen(false)}>
              混剪视频
            </Link>
            <Link href="/console/" onClick={() => setOpen(false)}>
              电商图设计
            </Link>
          </div>
          <Link
            href="/console/"
            onClick={() => setOpen(false)}
            className="mt-4 flex items-center justify-center rounded-full bg-[linear-gradient(100deg,#ff8a2b,#fb4512)] px-4 py-2.5 text-[14px] font-medium text-white"
          >
            进入工作台
          </Link>
        </div>
      ) : null}
    </header>
  );
}
