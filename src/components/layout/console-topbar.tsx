"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Bell, Menu, RefreshCw } from "lucide-react";

import { AccountMenu } from "@/components/sites/manju/AccountMenu";
import { BrandLogo } from "@/components/sites/manju/BrandLogo";
import { useAuth } from "@/components/sites/manju/providers";
import { useToast } from "@/components/ui/toast";
import { listNotifications } from "@/lib/api/notifications";
import { cn } from "@/lib/utils";
import { ThemeToggle } from "./theme-toggle";
import { topbarLinks } from "./workspace-nav";

type ConsoleTopbarProps = {
  onMenuOpen: () => void;
  onService: () => void;
  onPurchase: () => void;
};

export function ConsoleTopbar({ onMenuOpen, onService, onPurchase }: ConsoleTopbarProps) {
  const pathname = usePathname();
  const { user } = useAuth();
  const { toast } = useToast();
  const [unread, setUnread] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!user) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 退出登录后清空未读数
      setUnread(0);
      return;
    }
    let cancelled = false;
    listNotifications({ page: 1, pageSize: 1 })
      .then((data) => {
        if (!cancelled) setUnread(data.unread);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [user, pathname]);

  function handleRefresh() {
    setRefreshing(true);
    window.setTimeout(() => window.location.reload(), 280);
  }

  return (
    <header className="sticky top-0 z-40 border-b border-hairline bg-surface/95 backdrop-blur">
      <div className="flex h-16 items-center gap-4 px-4 sm:px-5">
        <div className="shrink-0">
          <BrandLogo tone="light" />
        </div>

        <nav
          aria-label="快捷入口"
          className="hidden items-center gap-5 text-[13px] text-ink-muted min-[1200px]:flex"
        >
          {topbarLinks.map((item) =>
            item.href ? (
              <Link
                key={item.key}
                href={item.href}
                className="whitespace-nowrap transition hover:text-ink-strong"
              >
                {item.label}
              </Link>
            ) : item.key === "service" ? (
              <button
                key={item.key}
                type="button"
                onClick={onService}
                className="whitespace-nowrap transition hover:text-ink-strong"
              >
                {item.label}
              </button>
            ) : (
              <button
                key={item.key}
                type="button"
                title="功能开发中"
                onClick={() =>
                  toast({
                    title: "客户端正在开发中",
                    description: "上线后会在这里提供下载。",
                    tone: "info",
                  })
                }
                className="whitespace-nowrap text-ink-dim transition hover:text-ink-muted"
              >
                {item.label}
              </button>
            ),
          )}
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={onPurchase}
            className="hidden h-9 items-center rounded-full bg-brand px-4 text-[13px] font-medium text-white transition hover:bg-brand-strong md:inline-flex"
          >
            积分充值
          </button>

          <button
            type="button"
            onClick={handleRefresh}
            aria-label="刷新页面"
            title="刷新"
            className="hidden h-9 w-9 place-items-center rounded-full border border-hairline text-ink-muted transition hover:border-brand/40 hover:text-brand-strong sm:grid"
          >
            <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
          </button>

          <Link
            href="/notifications"
            aria-label={unread > 0 ? `通知中心，${unread} 条未读` : "通知中心"}
            title="通知中心"
            className="relative grid h-9 w-9 place-items-center rounded-full border border-hairline text-ink-muted transition hover:border-brand/40 hover:text-brand-strong"
          >
            <Bell className="h-4 w-4" />
            {unread > 0 ? (
              <span className="absolute -right-0.5 -top-0.5 grid min-w-[16px] place-items-center rounded-full bg-brand px-1 text-[10px] font-medium leading-4 text-white">
                {unread > 99 ? "99+" : unread}
              </span>
            ) : null}
          </Link>

          <div className="hidden sm:block">
            <ThemeToggle />
          </div>

          <AccountMenu tone="light" />

          <button
            type="button"
            onClick={onMenuOpen}
            aria-label="打开菜单"
            className="grid h-9 w-9 place-items-center rounded-full border border-hairline text-ink transition hover:border-brand/40 hover:text-brand-strong min-[1200px]:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
