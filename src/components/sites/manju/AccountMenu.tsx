"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { errorMessage, formatPoints } from "@/lib/api";
import { useAuth } from "./providers";

export function AccountMenu({ tone = "light" }: { tone?: "light" | "dark" }) {
  const { user, ready, openLogin, logout, refreshUser, redeem } = useAuth();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClickOutside(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  if (!ready) {
    return <span className="h-9 w-24 animate-pulse rounded-full bg-black/5" />;
  }

  if (!user) {
    return (
      <button
        type="button"
        onClick={() => openLogin("login")}
        className={
          tone === "dark"
            ? "whitespace-nowrap rounded-full border border-white/20 px-4 py-1.5 text-[13px] text-white/85 transition hover:border-white/40 hover:text-white"
            : "whitespace-nowrap rounded-full border border-hairline px-4 py-1.5 text-[13px] text-ink transition hover:border-brand/40 hover:text-ink-strong"
        }
      >
        登录 / 注册
      </button>
    );
  }

  async function handleRedeem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!code.trim()) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await redeem(code.trim());
      setMessage(`兑换成功，增加 ${result.points} 点`);
      setCode("");
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className={
          tone === "dark"
            ? "flex items-center gap-2 whitespace-nowrap rounded-full border border-white/20 px-3.5 py-1.5 text-[13px] text-white/90 transition hover:border-white/40"
            : "flex items-center gap-2 whitespace-nowrap rounded-full border border-hairline px-3.5 py-1.5 text-[13px] text-ink transition hover:border-brand/40"
        }
      >
        <span className="hidden max-w-[110px] truncate sm:block">{user.nickname || user.username}</span>
        <span className={`shrink-0 ${tone === "dark" ? "text-[#ffb27a]" : "text-brand"}`}>
          {formatPoints(user.points)}点
        </span>
      </button>

      {open ? (
        <div className="absolute right-0 top-[calc(100%+8px)] z-50 w-[260px] rounded-[14px] border border-hairline bg-surface p-4 shadow-[0_18px_50px_rgba(15,23,42,0.16)]">
          <div className="flex items-center justify-between">
            <span className="text-[12px] text-[#8a94a6]">剩余点数</span>
            <strong className="text-[16px] text-brand">{formatPoints(user.points)}</strong>
          </div>
          <div className="mt-1 truncate text-[11px] text-ink-dim">{user.username}</div>

          <Link
            href="/account"
            onClick={() => setOpen(false)}
            className="mt-3 flex items-center justify-between rounded-[8px] bg-surface-muted px-2.5 py-2 transition hover:bg-surface-sunken"
          >
            <span className="text-[12px] text-ink">进入账户中心</span>
            <span className="text-[11px] text-ink-dim">流水 · 订单 · 卡密</span>
          </Link>

          <Link
            href="/notifications"
            onClick={() => setOpen(false)}
            className="mt-2 flex items-center justify-between rounded-[8px] bg-surface-muted px-2.5 py-2 transition hover:bg-surface-sunken"
          >
            <span className="text-[12px] text-ink">通知中心</span>
            <span className="text-[11px] text-ink-dim">任务 · 审核</span>
          </Link>

          <Link
            href="/agent"
            onClick={() => setOpen(false)}
            className="mt-2 flex items-center justify-between rounded-[8px] bg-surface-muted px-2.5 py-2 transition hover:bg-surface-sunken"
          >
            <span className="text-[12px] text-ink">代理中心</span>
            <span className="text-[11px] text-ink-dim">团队 · 佣金 · 站点</span>
          </Link>

          <form onSubmit={handleRedeem} className="mt-3 border-t border-hairline pt-3">
            <label className="text-[12px] text-ink-muted" htmlFor="redeem-code">
              卡密兑换
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="redeem-code"
                value={code}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
                placeholder="输入卡密"
                className="h-8 min-w-0 flex-1 rounded-[7px] border border-hairline px-2 text-[12px] outline-none focus:border-[#f97316]"
              />
              <button
                type="submit"
                disabled={busy || !code.trim()}
                className="h-8 shrink-0 rounded-[7px] bg-brand-soft px-3 text-[12px] text-brand disabled:opacity-50"
              >
                兑换
              </button>
            </div>
            {message ? <p className="mt-1.5 text-[11px] text-ink-muted">{message}</p> : null}
          </form>

          <div className="mt-3 flex gap-2 border-t border-hairline pt-3">
            <button
              type="button"
              onClick={() => void refreshUser()}
              className="h-8 flex-1 rounded-[7px] border border-hairline text-[12px] text-ink"
            >
              刷新点数
            </button>
            <button
              type="button"
              onClick={() => {
                void logout().finally(() => setOpen(false));
              }}
              className="h-8 flex-1 rounded-[7px] border border-hairline text-[12px] text-ink"
            >
              退出登录
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
