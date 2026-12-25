"use client";

import Link from "next/link";
import { useState } from "react";

import { AccountHeading, AccountPanel, useAccountLoad } from "@/components/sites/account/AccountUI";
import { useAuth } from "@/components/sites/manju/providers";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { agentOverview, formatTime } from "@/lib/api";

import {
  agentLevelLabel,
  commissionStatusMeta,
  formatMoney,
  formatRate,
  normalizeOverview,
  type OverviewView,
} from "./agent-utils";

const QUICK_LINKS = [
  { href: "/agent/team", label: "下级代理", desc: "查看直推与二级代理团队" },
  { href: "/agent/commission", label: "佣金与提现", desc: "查看佣金明细并申请提现" },
  { href: "/agent/site", label: "贴牌站点", desc: "配置品牌、域名与客服信息" },
];

function StatCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-[12px] border border-hairline bg-surface p-4">
      <p className="text-[12px] text-ink-muted">{label}</p>
      <p className="mt-2 text-[24px] font-semibold leading-none text-ink-strong">{value}</p>
      {hint ? <p className="mt-2 text-[11px] text-ink-dim">{hint}</p> : null}
    </div>
  );
}

export function AgentOverview() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [origin] = useState(() => (typeof window === "undefined" ? "" : window.location.origin));
  const { data, error, loading, reload } = useAccountLoad(() => agentOverview(), []);

  const view: OverviewView = normalizeOverview(data ?? {});
  const promoLink = view.code && origin ? `${origin}/?agent_code=${encodeURIComponent(view.code)}` : "";

  async function copyText(text: string, title: string) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast({ tone: "success", title });
    } catch {
      toast({ tone: "error", title: "复制失败", description: "浏览器未授权剪贴板，请手动选择复制。" });
    }
  }

  return (
    <div>
      <AccountHeading
        title="代理总览"
        description="查看推广数据、团队规模与佣金收益，管理下级代理和贴牌站点。"
        action={
          <Button variant="soft" size="md" onClick={reload} disabled={loading}>
            刷新数据
          </Button>
        }
      />

      {error ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-warning/30 bg-warning-soft/50 px-4 py-3 text-[12px] text-warning">
          <span>代理数据加载失败：{error}</span>
          <Button type="button" variant="outline" size="md" onClick={reload}>
            重试
          </Button>
        </div>
      ) : null}

      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((item) => (
            <Skeleton key={item} className="h-[92px] w-full" />
          ))}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="团队人数" value={`${view.teamCount}`} hint={`直推 ${view.directCount} · 二级 ${view.subCount}`} />
          <StatCard label="累计佣金" value={formatMoney(view.totalCommission)} hint={`本月 ${formatMoney(view.monthCommission)}`} />
          <StatCard label="可提现" value={formatMoney(view.availableCommission)} hint="以结算记录为准" />
          <StatCard label="待结算" value={formatMoney(view.pendingCommission)} hint={`已提现 ${formatMoney(view.withdrawnAmount)}`} />
        </div>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          <AccountPanel title="代理身份">
            {loading ? (
              <div className="space-y-3">
                <Skeleton className="h-7 w-48" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[12px] text-ink-muted">代理名称</p>
                    <p className="mt-1 truncate text-[18px] font-semibold text-ink-strong">
                      {view.name || user?.nickname || user?.username || "未命名代理"}
                    </p>
                    <p className="mt-1 break-all font-mono text-[12px] text-ink-muted">
                      推广码 {view.code || "暂未生成"}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-[11px] text-brand-strong">
                      {agentLevelLabel(view.level)}
                    </span>
                    <span
                      className={
                        view.status === 1
                          ? "rounded-full bg-success-soft px-2.5 py-0.5 text-[11px] text-success"
                          : "rounded-full bg-danger-soft px-2.5 py-0.5 text-[11px] text-danger"
                      }
                    >
                      {view.status === 1 ? "已启用" : "已停用"}
                    </span>
                  </div>
                </div>

                <dl className="grid gap-3 text-[12px] sm:grid-cols-3">
                  <div className="rounded-[10px] bg-surface-muted px-3 py-2.5">
                    <dt className="text-ink-dim">直推佣金</dt>
                    <dd className="mt-1 text-[14px] font-medium text-ink-strong">{formatRate(view.directRate)}</dd>
                  </div>
                  <div className="rounded-[10px] bg-surface-muted px-3 py-2.5">
                    <dt className="text-ink-dim">二级佣金</dt>
                    <dd className="mt-1 text-[14px] font-medium text-ink-strong">{formatRate(view.subRate)}</dd>
                  </div>
                  <div className="rounded-[10px] bg-surface-muted px-3 py-2.5">
                    <dt className="text-ink-dim">上级代理</dt>
                    <dd className="mt-1 truncate text-[14px] font-medium text-ink-strong">{view.parentName || "平台直营"}</dd>
                  </div>
                </dl>

                {!view.code ? (
                  <p className="rounded-[10px] border border-hairline bg-surface-muted px-3 py-2.5 text-[12px] text-ink-muted">
                    当前账号还没有开通代理权限，可联系客服开通后再查看推广数据。
                  </p>
                ) : null}

                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="md" disabled={!view.code} onClick={() => void copyText(view.code, "推广码已复制")}>
                    复制推广码
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="md"
                    disabled={!promoLink}
                    onClick={() => void copyText(promoLink, "推广链接已复制")}
                  >
                    复制推广链接
                  </Button>
                </div>
              </div>
            )}
          </AccountPanel>

          <AccountPanel
            title="最近佣金"
            description="按订单产生的佣金记录"
            action={
              <Link href="/agent/commission" className="text-[12px] text-brand-strong">
                查看全部 →
              </Link>
            }
          >
            {loading ? (
              <div className="space-y-2">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : view.recentCommissions.length ? (
              <ul className="divide-y divide-hairline">
                {view.recentCommissions.slice(0, 5).map((item, index) => {
                  const status = commissionStatusMeta(item.status);
                  return (
                    <li key={item.id ?? index} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[12px]">
                      <div className="min-w-0">
                        <p className="truncate text-ink-strong">
                          {item.user_nickname || item.user_username || item.order_no || `佣金 #${item.id ?? index + 1}`}
                        </p>
                        <p className="mt-0.5 text-[11px] text-ink-dim">{item.create_time ? formatTime(item.create_time) : "-"}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] ${status.tone}`}>{status.label}</span>
                        <span className="font-medium text-ink-strong">{formatMoney(item.commission_amount ?? 0)}</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-[12px] text-ink-muted">暂无佣金记录，团队产生充值订单后会显示在这里。</p>
            )}
          </AccountPanel>
        </div>

        <div className="space-y-4">
          <AccountPanel title="快捷入口">
            <div className="space-y-2">
              {QUICK_LINKS.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="block rounded-[10px] border border-hairline px-3 py-2.5 transition hover:border-brand/40 hover:bg-brand-soft/40"
                >
                  <p className="text-[13px] font-medium text-ink-strong">{item.label}</p>
                  <p className="mt-0.5 text-[11px] text-ink-muted">{item.desc}</p>
                </Link>
              ))}
            </div>
          </AccountPanel>

          <AccountPanel title="最近新增下级">
            {loading ? (
              <div className="space-y-2">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : view.recentTeam.length ? (
              <ul className="divide-y divide-hairline">
                {view.recentTeam.slice(0, 5).map((item, index) => (
                  <li key={item.id ?? index} className="flex items-center justify-between gap-2 py-2.5 text-[12px]">
                    <div className="min-w-0">
                      <p className="truncate text-ink-strong">{item.name || item.username || `代理 #${item.id ?? index + 1}`}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-ink-dim">{item.agent_code || "-"}</p>
                    </div>
                    <span className="shrink-0 text-ink-muted">{agentLevelLabel(Number(item.level))}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[12px] text-ink-muted">暂无下级代理，可在「下级代理」页新增。</p>
            )}
          </AccountPanel>
        </div>
      </div>
    </div>
  );
}
