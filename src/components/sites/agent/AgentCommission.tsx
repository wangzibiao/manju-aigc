"use client";

import { useState, type FormEvent } from "react";

import { AccountHeading, AccountPanel, useAccountLoad } from "@/components/sites/account/AccountUI";
import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import {
  agentCommissions,
  agentOverview,
  agentWithdrawals,
  applyAgentWithdrawal,
  errorMessage,
  formatTime,
} from "@/lib/api";
import { cn } from "@/lib/utils";

import {
  commissionStatusMeta,
  formatMoney,
  formatRate,
  normalizeCommissionPage,
  normalizeOverview,
  normalizeWithdrawalPage,
  withdrawalChannelLabel,
  withdrawalStatusMeta,
} from "./agent-utils";

const CHANNELS = [
  { value: "wechat", label: "微信" },
  { value: "alipay", label: "支付宝" },
  { value: "bank", label: "银行卡" },
];

function SummaryCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-[12px] border border-hairline bg-surface p-4">
      <p className="text-[12px] text-ink-muted">{label}</p>
      <p className="mt-2 text-[24px] font-semibold leading-none text-ink-strong">{value}</p>
      {hint ? <p className="mt-2 text-[11px] text-ink-dim">{hint}</p> : null}
    </div>
  );
}

export function AgentCommission() {
  const { toast } = useToast();
  const [tab, setTab] = useState<"commission" | "withdrawal">("commission");
  const [commissionPage, setCommissionPage] = useState(1);
  const [withdrawalPage, setWithdrawalPage] = useState(1);
  const [amount, setAmount] = useState("");
  const [channel, setChannel] = useState("wechat");
  const [account, setAccount] = useState("");
  const [remark, setRemark] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const overview = useAccountLoad(() => agentOverview(), []);
  const commissions = useAccountLoad(() => agentCommissions(commissionPage, 10), [commissionPage]);
  const withdrawals = useAccountLoad(() => agentWithdrawals(withdrawalPage, 10), [withdrawalPage]);

  const view = normalizeOverview(overview.data ?? {});
  const commissionResult = normalizeCommissionPage(commissions.data ?? {});
  const withdrawalResult = normalizeWithdrawalPage(withdrawals.data ?? {});
  const error = overview.error || commissions.error || withdrawals.error;

  function reloadAll() {
    overview.reload();
    commissions.reload();
    withdrawals.reload();
  }

  async function submitWithdrawal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const yuan = Number(amount);
    if (!Number.isFinite(yuan) || yuan <= 0) {
      toast({ tone: "warning", title: "请输入正确的提现金额" });
      return;
    }
    if (view.availableCommission <= 0) {
      toast({ tone: "warning", title: "暂无可提现佣金", description: "佣金结算后才可申请提现。" });
      return;
    }
    const cents = Math.round(yuan * 100);
    if (cents > view.availableCommission) {
      toast({ tone: "warning", title: "超出可提现金额", description: `当前最多可提现 ${formatMoney(view.availableCommission)}。` });
      return;
    }
    if (!account.trim()) {
      toast({ tone: "warning", title: "请填写收款账号" });
      return;
    }
    setSubmitting(true);
    try {
      await applyAgentWithdrawal({ amount: cents, channel, account: account.trim(), remark: remark.trim() });
      toast({ tone: "success", title: "提现申请已提交", description: "审核通过后将按渠道打款。" });
      setAmount("");
      setAccount("");
      setRemark("");
      setTab("withdrawal");
      setWithdrawalPage(1);
      overview.reload();
      withdrawals.reload();
    } catch (withdrawError) {
      toast({ tone: "error", title: "提现申请失败", description: errorMessage(withdrawError) });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <AccountHeading
        title="佣金与提现"
        description="查看订单佣金明细、结算状态，并申请提现。"
        action={
          <Button variant="soft" size="md" onClick={reloadAll} disabled={overview.loading || commissions.loading}>
            刷新数据
          </Button>
        }
      />

      {error ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-warning/30 bg-warning-soft/50 px-4 py-3 text-[12px] text-warning">
          <span>佣金数据加载失败：{error}</span>
          <Button type="button" variant="outline" size="md" onClick={reloadAll}>
            重试
          </Button>
        </div>
      ) : null}

      {overview.loading ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((item) => (
            <Skeleton key={item} className="h-[92px] w-full" />
          ))}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <SummaryCard label="累计佣金" value={formatMoney(view.totalCommission)} hint={`本月 ${formatMoney(view.monthCommission)}`} />
          <SummaryCard label="可提现" value={formatMoney(view.availableCommission)} hint="以结算记录为准" />
          <SummaryCard label="待结算" value={formatMoney(view.pendingCommission)} hint="订单结算后转为可提现" />
          <SummaryCard label="已提现" value={formatMoney(view.withdrawnAmount)} hint="含审核中的申请" />
        </div>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <AccountPanel
          title="佣金明细"
          action={
            <div className="flex gap-1 rounded-full bg-surface-muted p-1">
              <button
                type="button"
                onClick={() => setTab("commission")}
                className={cn(
                  "rounded-full px-3 py-1 text-[12px] transition",
                  tab === "commission" ? "bg-surface font-medium text-brand-strong shadow-sm" : "text-ink-muted",
                )}
              >
                佣金记录
              </button>
              <button
                type="button"
                onClick={() => setTab("withdrawal")}
                className={cn(
                  "rounded-full px-3 py-1 text-[12px] transition",
                  tab === "withdrawal" ? "bg-surface font-medium text-brand-strong shadow-sm" : "text-ink-muted",
                )}
              >
                提现记录
              </button>
            </div>
          }
        >
          {tab === "commission" ? (
            commissions.loading ? (
              <div className="space-y-2">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : commissionResult.list.length ? (
              <>
                <div className="hidden overflow-x-auto sm:block">
                  <table className="w-full text-left text-[12px]">
                    <thead className="text-ink-dim">
                      <tr>
                        <th className="py-2 font-normal">订单 / 用户</th>
                        <th className="py-2 font-normal">订单金额</th>
                        <th className="py-2 font-normal">佣金</th>
                        <th className="py-2 font-normal">比例</th>
                        <th className="py-2 font-normal">状态</th>
                        <th className="py-2 text-right font-normal">时间</th>
                      </tr>
                    </thead>
                    <tbody>
                      {commissionResult.list.map((item, index) => {
                        const status = commissionStatusMeta(item.status);
                        return (
                          <tr key={item.id ?? index} className="border-t border-hairline">
                            <td className="py-2.5">
                              <p className="font-mono text-[12px] text-ink-strong">{item.order_no || `#${item.id ?? "-"}`}</p>
                              <p className="mt-0.5 text-[11px] text-ink-dim">
                                {item.user_nickname || item.user_username || `用户 ${item.user_id ?? "-"}`}
                              </p>
                            </td>
                            <td className="py-2.5 text-ink-muted">{formatMoney(item.amount ?? 0)}</td>
                            <td className="py-2.5 font-medium text-ink-strong">{formatMoney(item.commission_amount ?? 0)}</td>
                            <td className="py-2.5 text-ink-muted">{formatRate(item.rate ?? 0)}</td>
                            <td className="py-2.5">
                              <span className={`rounded-full px-2 py-0.5 text-[11px] ${status.tone}`}>{status.label}</span>
                            </td>
                            <td className="py-2.5 text-right text-ink-dim">
                              {item.create_time ? formatTime(item.create_time) : "-"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="space-y-2 sm:hidden">
                  {commissionResult.list.map((item, index) => {
                    const status = commissionStatusMeta(item.status);
                    return (
                      <div key={item.id ?? index} className="rounded-[10px] border border-hairline px-3 py-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-mono text-[12px] text-ink-strong">{item.order_no || `#${item.id ?? "-"}`}</span>
                          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${status.tone}`}>{status.label}</span>
                        </div>
                        <div className="mt-1.5 flex items-center justify-between text-[11px] text-ink-muted">
                          <span>{item.user_nickname || item.user_username || `用户 ${item.user_id ?? "-"}`}</span>
                          <span className="font-medium text-ink-strong">{formatMoney(item.commission_amount ?? 0)}</span>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[11px] text-ink-dim">
                          <span>订单 {formatMoney(item.amount ?? 0)}</span>
                          <span>{item.create_time ? formatTime(item.create_time) : "-"}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {commissionResult.totalPages > 1 ? (
                  <div className="mt-4 flex items-center justify-between text-[12px] text-ink-muted">
                    <button
                      type="button"
                      disabled={commissionPage <= 1}
                      onClick={() => setCommissionPage(commissionPage - 1)}
                      className="rounded-[6px] border border-hairline px-3 py-1.5 transition hover:text-brand disabled:opacity-40"
                    >
                      上一页
                    </button>
                    <span>
                      {commissionPage} / {commissionResult.totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={commissionPage >= commissionResult.totalPages}
                      onClick={() => setCommissionPage(commissionPage + 1)}
                      className="rounded-[6px] border border-hairline px-3 py-1.5 transition hover:text-brand disabled:opacity-40"
                    >
                      下一页
                    </button>
                  </div>
                ) : null}
              </>
            ) : (
              <Empty title="暂无佣金记录" description="团队产生充值订单并结算后，佣金会显示在这里。" />
            )
          ) : withdrawals.loading ? (
            <div className="space-y-2">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : withdrawalResult.list.length ? (
            <>
              <div className="hidden overflow-x-auto sm:block">
                <table className="w-full text-left text-[12px]">
                  <thead className="text-ink-dim">
                    <tr>
                      <th className="py-2 font-normal">提现金额</th>
                      <th className="py-2 font-normal">渠道</th>
                      <th className="py-2 font-normal">收款账号</th>
                      <th className="py-2 font-normal">状态</th>
                      <th className="py-2 text-right font-normal">申请时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    {withdrawalResult.list.map((item, index) => {
                      const status = withdrawalStatusMeta(item.status);
                      return (
                        <tr key={item.id ?? index} className="border-t border-hairline">
                          <td className="py-2.5 font-medium text-ink-strong">{formatMoney(item.amount ?? 0)}</td>
                          <td className="py-2.5 text-ink-muted">{withdrawalChannelLabel(item.channel ?? "")}</td>
                          <td className="py-2.5 text-ink-muted">{item.account || "-"}</td>
                          <td className="py-2.5">
                            <span className={`rounded-full px-2 py-0.5 text-[11px] ${status.tone}`}>{status.label}</span>
                          </td>
                          <td className="py-2.5 text-right text-ink-dim">
                            {item.create_time ? formatTime(item.create_time) : "-"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="space-y-2 sm:hidden">
                {withdrawalResult.list.map((item, index) => {
                  const status = withdrawalStatusMeta(item.status);
                  return (
                    <div key={item.id ?? index} className="rounded-[10px] border border-hairline px-3 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-medium text-ink-strong">{formatMoney(item.amount ?? 0)}</span>
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${status.tone}`}>{status.label}</span>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[11px] text-ink-dim">
                        <span>
                          {withdrawalChannelLabel(item.channel ?? "")} · {item.account || "-"}
                        </span>
                        <span>{item.create_time ? formatTime(item.create_time) : "-"}</span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {withdrawalResult.totalPages > 1 ? (
                <div className="mt-4 flex items-center justify-between text-[12px] text-ink-muted">
                  <button
                    type="button"
                    disabled={withdrawalPage <= 1}
                    onClick={() => setWithdrawalPage(withdrawalPage - 1)}
                    className="rounded-[6px] border border-hairline px-3 py-1.5 transition hover:text-brand disabled:opacity-40"
                  >
                    上一页
                  </button>
                  <span>
                    {withdrawalPage} / {withdrawalResult.totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={withdrawalPage >= withdrawalResult.totalPages}
                    onClick={() => setWithdrawalPage(withdrawalPage + 1)}
                    className="rounded-[6px] border border-hairline px-3 py-1.5 transition hover:text-brand disabled:opacity-40"
                  >
                    下一页
                  </button>
                </div>
              ) : null}
            </>
          ) : (
            <Empty title="暂无提现记录" description="提交提现申请后可在这里查看审核与打款进度。" />
          )}
        </AccountPanel>

        <div className="space-y-4">
          <AccountPanel title="申请提现" description={`可提现余额 ${formatMoney(view.availableCommission)}`}>
            <form onSubmit={submitWithdrawal} className="space-y-3">
              <label className="block text-[12px] text-ink-muted">
                提现金额（元）
                <input
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                  className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
                />
              </label>
              <label className="block text-[12px] text-ink-muted">
                收款渠道
                <select
                  value={channel}
                  onChange={(event) => setChannel(event.target.value)}
                  className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
                >
                  {CHANNELS.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-[12px] text-ink-muted">
                收款账号
                <input
                  value={account}
                  onChange={(event) => setAccount(event.target.value)}
                  maxLength={64}
                  placeholder="微信号 / 支付宝账号 / 银行卡号"
                  className="mt-1 h-10 w-full rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
                />
              </label>
              <label className="block text-[12px] text-ink-muted">
                备注
                <textarea
                  value={remark}
                  onChange={(event) => setRemark(event.target.value)}
                  rows={2}
                  maxLength={120}
                  placeholder="选填，例如收款人姓名"
                  className="mt-1 w-full rounded-[8px] border border-hairline bg-surface px-3 py-2 text-[13px] text-ink-strong outline-none focus:border-brand"
                />
              </label>
              <Button
                type="submit"
                variant="brand"
                size="md"
                className="w-full"
                disabled={submitting || !amount.trim() || !account.trim()}
              >
                {submitting ? "提交中…" : "提交提现申请"}
              </Button>
              <p className="text-[11px] leading-5 text-ink-dim">
                提现申请提交后需人工审核，审核通过后按所选渠道打款；如有疑问请联系客服。
              </p>
            </form>
          </AccountPanel>
        </div>
      </div>
    </div>
  );
}
