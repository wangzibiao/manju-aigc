"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import { MobileTabBar, type MobileTabKey } from "@/components/layout/mobile-tab-bar";
import { BrandLogo } from "@/components/sites/manju/BrandLogo";
import { PurchaseDialog } from "@/components/sites/manju/PurchaseDialog";
import { useSite } from "@/components/sites/manju/providers";
import { useToast } from "@/components/ui/toast";
import { assetUrl } from "@/lib/api";
import { cn } from "@/lib/utils";
import { ConsoleTopbar } from "./console-topbar";
import { ThemeToggle, WorkspaceThemeProvider } from "./theme-toggle";
import {
  isWorkspaceItemActive,
  topbarLinks,
  workspaceGroups,
  type WorkspaceNavGroup,
  type WorkspaceNavItem,
} from "./workspace-nav";

function NavTile({
  item,
  pathname,
  onNavigate,
}: {
  item: WorkspaceNavItem;
  pathname: string;
  onNavigate?: () => void;
}) {
  const active = isWorkspaceItemActive(pathname, item);
  const content = item.soon ? (
    <span className="flex min-w-0 flex-col items-center leading-tight">
      <span className="w-full truncate text-center">{item.label}</span>
      <span className="text-[8px] text-ink-dim">开发中</span>
    </span>
  ) : (
    <span className="w-full truncate text-center">{item.label}</span>
  );

  if (!item.href) {
    return (
      <span
        aria-disabled="true"
        title={`${item.label}（功能开发中）`}
        className="relative flex h-10 cursor-not-allowed items-center justify-center rounded-[9px] border border-dashed border-hairline px-2 text-[12px] text-ink-dim"
      >
        {content}
      </span>
    );
  }

  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      title={item.label}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex h-10 items-center justify-center rounded-[9px] px-2 text-[12px] transition",
        active
          ? "bg-brand-soft font-medium text-brand-strong"
          : "text-ink hover:bg-surface-muted",
      )}
    >
      {content}
    </Link>
  );
}

function NavGroups({
  groups,
  pathname,
  onNavigate,
}: {
  groups: WorkspaceNavGroup[];
  pathname: string;
  onNavigate?: () => void;
}) {
  return (
    <>
      {groups.map((group, index) => (
        <div
          key={group.key}
          className={cn(
            index > 0 && "mt-1",
            !group.label && index > 0 && "mt-3 border-t border-hairline pt-3",
          )}
        >
          {group.label ? (
            <p className="px-2 pb-1 pt-1.5 text-[11px] font-medium text-ink-dim">{group.label}</p>
          ) : null}
          <div className="grid grid-cols-2 gap-1">
            {group.items.map((item) => (
              <NavTile key={item.key} item={item} pathname={pathname} onNavigate={onNavigate} />
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

function WorkspaceSidebar({
  groups,
  pathname,
}: {
  groups: WorkspaceNavGroup[];
  pathname: string;
}) {
  return (
    <aside className="sticky top-16 hidden h-[calc(100vh-4rem)] w-[236px] shrink-0 overflow-y-auto border-r border-hairline bg-surface lg:block">
      <nav className="flex min-h-full flex-col px-3 py-2" aria-label="工作台导航">
        <NavGroups groups={groups} pathname={pathname} />
      </nav>
    </aside>
  );
}

function ServiceDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { config } = useSite();
  const qrCode = config.customer_service_qrcode ? assetUrl(config.customer_service_qrcode) : "";

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = overflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center px-4">
      <div className="absolute inset-0 bg-ink-strong/45 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="在线客服"
        className="relative w-full max-w-[360px] rounded-[16px] border border-hairline bg-surface p-5 shadow-pop"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[15px] font-semibold text-ink-strong">
              {config.customer_service_title || "在线客服"}
            </p>
            <p className="mt-1 text-[12px] leading-5 text-ink-muted">
              {config.customer_service_desc || "充值、技术支持请联系在线客服"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭客服"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-hairline text-[14px] text-ink-muted"
          >
            ×
          </button>
        </div>
        <div className="mt-4 flex items-center gap-4">
          {qrCode ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qrCode}
              alt="客服二维码"
              className="h-[120px] w-[120px] rounded-[10px] border border-hairline object-cover"
            />
          ) : (
            <div className="grid h-[120px] w-[120px] shrink-0 place-items-center rounded-[10px] border border-hairline bg-surface-muted text-[11px] text-ink-dim">
              客服二维码
            </div>
          )}
          <div className="min-w-0 flex-1 text-[12px] leading-6 text-ink">
            <p className="break-all">{config.customer_service_wechat || "QQ：401890440"}</p>
            <p className="mt-1 text-[11px] text-ink-dim">添加后可直接咨询充值与工具使用问题。</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function WorkspaceDrawer({
  groups,
  open,
  onClose,
  pathname,
  onService,
  onPurchase,
}: {
  groups: WorkspaceNavGroup[];
  open: boolean;
  onClose: () => void;
  pathname: string;
  onService: () => void;
  onPurchase: () => void;
}) {
  const { toast } = useToast();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = overflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  const utilityClass =
    "flex w-full items-center justify-between gap-2 rounded-[9px] px-2.5 py-2 text-[13px] text-ink transition hover:bg-surface-muted";

  return (
    <div className="fixed inset-0 z-50 min-[1200px]:hidden">
      <div
        className="absolute inset-0 bg-ink-strong/45 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="工作台菜单"
        className="absolute inset-y-0 left-0 flex w-[86%] max-w-[320px] flex-col overflow-y-auto bg-surface shadow-pop"
      >
        <div className="flex items-center justify-between border-b border-hairline px-4 py-3">
          <BrandLogo tone="light" />
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭菜单"
            className="grid h-8 w-8 place-items-center rounded-full border border-hairline text-[14px] text-ink-muted"
          >
            ×
          </button>
        </div>

        <div className="flex-1 px-3 py-3">
          <button
            type="button"
            onClick={() => {
              onClose();
              onPurchase();
            }}
            className="mb-3 h-10 w-full rounded-[9px] bg-brand text-[13px] font-medium text-white"
          >
            积分充值
          </button>

          <NavGroups groups={groups} pathname={pathname} onNavigate={onClose} />

          <p className="mt-4 border-t border-hairline px-2 pb-1.5 pt-4 text-[11px] font-medium text-ink-dim">
            服务与帮助
          </p>
          <nav className="space-y-0.5" aria-label="服务与帮助">
            {topbarLinks.map((item) =>
              item.href ? (
                <Link key={item.key} href={item.href} onClick={onClose} className={utilityClass}>
                  <span>{item.label}</span>
                  <span className="text-[12px] text-ink-dim">›</span>
                </Link>
              ) : item.key === "service" ? (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    onClose();
                    onService();
                  }}
                  className={utilityClass}
                >
                  <span>{item.label}</span>
                  <span className="text-[12px] text-ink-dim">›</span>
                </button>
              ) : (
                <button
                  key={item.key}
                  type="button"
                  onClick={() =>
                    toast({
                      title: "客户端正在开发中",
                      description: "上线后会在这里提供下载。",
                      tone: "info",
                    })
                  }
                  className={utilityClass}
                >
                  <span className="text-ink-dim">{item.label}</span>
                  <span className="rounded-full bg-surface-sunken px-1.5 py-0.5 text-[10px] text-ink-dim">
                    开发中
                  </span>
                </button>
              ),
            )}
          </nav>

          <div className="mt-4 flex items-center justify-between rounded-[9px] border border-hairline px-3 py-2">
            <span className="text-[12px] text-ink-muted">主题</span>
            <ThemeToggle />
          </div>
        </div>
      </aside>
    </div>
  );
}

type ConsoleShellProps = {
  mode?: string;
  tool?: string;
  tab?: string;
  children: ReactNode;
};

function getMobileTab(pathname: string): MobileTabKey {
  if (pathname.startsWith("/console/records")) return "records";
  if (pathname.startsWith("/account")) return "account";
  if (pathname.startsWith("/console/scenarios") || pathname.startsWith("/projects")) return "create";
  return "home";
}

export function ConsoleShell({ children }: ConsoleShellProps) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [serviceOpen, setServiceOpen] = useState(false);
  const [purchaseOpen, setPurchaseOpen] = useState(false);
  const mobileTab: MobileTabKey = getMobileTab(pathname);
  const groups = workspaceGroups;

  return (
    <WorkspaceThemeProvider>
      <div className="console-shell min-h-screen text-ink">
        <ConsoleTopbar
          onMenuOpen={() => setMenuOpen(true)}
          onService={() => setServiceOpen(true)}
          onPurchase={() => setPurchaseOpen(true)}
        />
        <div className="mx-auto flex max-w-[1480px]">
          <WorkspaceSidebar groups={groups} pathname={pathname} />
          <main className="min-w-0 flex-1 p-4 pb-[92px] sm:p-5 sm:pb-[92px] lg:p-6">{children}</main>
        </div>
        <WorkspaceDrawer
          groups={groups}
          open={menuOpen}
          onClose={() => setMenuOpen(false)}
          pathname={pathname}
          onService={() => setServiceOpen(true)}
          onPurchase={() => setPurchaseOpen(true)}
        />
        <ServiceDialog open={serviceOpen} onClose={() => setServiceOpen(false)} />
        <PurchaseDialog open={purchaseOpen} onClose={() => setPurchaseOpen(false)} />
        <MobileTabBar active={mobileTab} />
      </div>
    </WorkspaceThemeProvider>
  );
}
