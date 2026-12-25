"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { AccountShell } from "@/components/sites/account/AccountShell";
import { useAuth } from "@/components/sites/manju/providers";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export default function AccountLayout({ children }: { children: ReactNode }) {
  const { user, ready, openLogin } = useAuth();

  if (!ready) {
    return (
      <AccountShell>
        <div className="space-y-4">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      </AccountShell>
    );
  }

  if (!user) {
    return (
      <AccountShell>
        <div className="mx-auto mt-10 max-w-[520px] rounded-[18px] border border-hairline bg-surface p-8 text-center shadow-card">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-brand-soft text-[22px] text-brand">
            ◉
          </span>
          <h1 className="mt-5 text-[22px] font-semibold text-ink-strong">登录后查看账户中心</h1>
          <p className="mt-2 text-[13px] leading-6 text-ink-muted">
            登录后可查看点数余额、消费流水、充值订单，并兑换卡密与修改资料。
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Button variant="brand" size="lg" onClick={() => openLogin("login")}>
              登录 / 注册
            </Button>
            <Link
              href="/console"
              className="inline-flex h-9 items-center rounded-lg border border-hairline px-4 text-[13px] text-ink-muted transition hover:border-brand/40 hover:text-brand-strong"
            >
              返回首页
            </Link>
          </div>
        </div>
      </AccountShell>
    );
  }

  return <AccountShell>{children}</AccountShell>;
}
