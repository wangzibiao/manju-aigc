"use client";

import Link from "next/link";
import { useState } from "react";

import {
  AccountHeading,
  AccountPanel,
  PointLogList,
  useAccountLoad,
} from "@/components/sites/account/AccountUI";
import { PurchaseDialog } from "@/components/sites/manju/PurchaseDialog";
import { useAuth } from "@/components/sites/manju/providers";
import { Button } from "@/components/ui/button";
import { formatPoints, pointLogs } from "@/lib/api";

const QUICK_LINKS = [
  { href: "/account/points", label: "点数流水", desc: "查看消费、退款与充值明细" },
  { href: "/account/orders", label: "订单记录", desc: "查看已到账的充值订单" },
  { href: "/account/redeem", label: "卡密兑换", desc: "输入卡密兑换点数" },
  { href: "/account/invite", label: "邀请中心", desc: "邀请好友注册，获取点数奖励" },
  { href: "/agent", label: "代理中心", desc: "推广数据、下级团队与佣金提现" },
  { href: "/account/settings", label: "资料与密码", desc: "修改昵称与查看账号信息" },
];

export default function AccountOverviewPage() {
  const { user, refreshUser } = useAuth();
  const [purchaseOpen, setPurchaseOpen] = useState(false);
  const { data, loading, error, reload } = useAccountLoad(() => pointLogs("consume", 1, 5), []);

  if (!user) return null;

  return (
    <div>
      <AccountHeading
        title="账户总览"
        description="查看点数余额、最近消费与常用账户入口。"
        action={
          <Button variant="soft" size="md" onClick={() => void refreshUser()}>
            刷新余额
          </Button>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
        <section className="relative overflow-hidden rounded-[18px] bg-[linear-gradient(135deg,#ff8a3c,#fb4512)] p-6 text-white shadow-[0_18px_40px_rgba(251,69,18,0.28)]">
          <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-white/15" />
          <p className="text-[12px] text-white/80">当前点数余额</p>
          <p className="mt-2 text-[38px] font-bold leading-none">
            {formatPoints(user.points)}
            <span className="ml-2 text-[14px] font-normal text-white/80">点</span>
          </p>
          <p className="mt-3 text-[12px] text-white/80">点数可用于解析、改写、图片生成与视频生成。</p>
          <div className="mt-5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setPurchaseOpen(true)}
              className="h-9 rounded-[9px] bg-white px-4 text-[13px] font-medium text-[#e04a0e] transition hover:bg-white/90"
            >
              充值点数
            </button>
            <Link
              href="/account/redeem"
              className="inline-flex h-9 items-center rounded-[9px] border border-white/40 px-4 text-[13px] text-white transition hover:bg-white/10"
            >
              卡密兑换
            </Link>
          </div>
        </section>

        <AccountPanel title="账号信息">
          <dl className="space-y-3 text-[13px]">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-muted">昵称</dt>
              <dd className="truncate font-medium text-ink-strong">{user.nickname || user.username}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-muted">登录账号</dt>
              <dd className="truncate text-ink">{user.mobile || user.username}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-muted">用户 ID</dt>
              <dd className="text-ink">{user.id}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-muted">账号状态</dt>
              <dd>
                <span
                  className={
                    user.status === 1
                      ? "rounded-full bg-success-soft px-2.5 py-0.5 text-[11px] text-success"
                      : "rounded-full bg-danger-soft px-2.5 py-0.5 text-[11px] text-danger"
                  }
                >
                  {user.status === 1 ? "正常" : "已禁用"}
                </span>
              </dd>
            </div>
          </dl>
        </AccountPanel>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {QUICK_LINKS.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="group rounded-[14px] border border-hairline bg-surface p-4 transition hover:border-brand/40 hover:shadow-card"
          >
            <p className="text-[14px] font-medium text-ink-strong group-hover:text-brand-strong">{item.label}</p>
            <p className="mt-1 text-[12px] leading-5 text-ink-muted">{item.desc}</p>
          </Link>
        ))}
      </div>

      <AccountPanel
        className="mt-4"
        title="最近消费"
        description="展示最近 5 条消费记录"
        action={
          <Link href="/account/points" className="text-[12px] text-brand-strong">
            查看全部 →
          </Link>
        }
      >
        <PointLogList logs={data?.list ?? []} loading={loading} error={error} onRetry={reload} />
      </AccountPanel>

      <PurchaseDialog open={purchaseOpen} onClose={() => setPurchaseOpen(false)} />
    </div>
  );
}
