"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import {
  AccountHeading,
  AccountPanel,
  pointSceneLabel,
  useAccountLoad,
} from "@/components/sites/account/AccountUI";
import { PurchaseDialog } from "@/components/sites/manju/PurchaseDialog";
import { useAuth } from "@/components/sites/manju/providers";
import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { formatPoints, formatTime, paymentOrder, pointLogs, type PaymentOrder } from "@/lib/api";
import { readPendingOrders, removePendingOrder, type PendingOrder } from "@/lib/pending-orders";

const PENDING_MAX_AGE = 2 * 60 * 60;

export default function AccountOrdersPage() {
  const { user, refreshUser } = useAuth();
  const [page, setPage] = useState(1);
  const [purchaseOpen, setPurchaseOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [resumeNo, setResumeNo] = useState<string | undefined>();
  const [pending, setPending] = useState<PendingOrder[]>([]);
  const [checking, setChecking] = useState(false);
  const { data, loading, error, reload } = useAccountLoad(() => pointLogs("recharge", page, 20), [page]);

  const userId = user?.id ?? 0;

  const refreshPending = useCallback(async () => {
    if (!userId) {
      setPending([]);
      return;
    }
    setChecking(true);
    try {
      const saved = readPendingOrders(userId).filter((item) => {
        const fresh = !item.create_time || Date.now() / 1000 - item.create_time < PENDING_MAX_AGE;
        if (!fresh) removePendingOrder(userId, item.order_no);
        return fresh;
      });
      if (!saved.length) {
        setPending([]);
        return;
      }
      const checked = await Promise.all(
        saved.slice(0, 10).map(async (item) => {
          try {
            return { item, order: await paymentOrder(item.order_no) };
          } catch {
            return { item, order: null as PaymentOrder | null };
          }
        }),
      );
      let paid = false;
      const alive: PendingOrder[] = [];
      for (const { item, order } of checked) {
        if (order && order.status === "paid") {
          removePendingOrder(userId, item.order_no);
          paid = true;
          continue;
        }
        if (order && ["cancelled", "expired", "failed"].includes(order.status)) {
          removePendingOrder(userId, item.order_no);
          continue;
        }
        alive.push(
          order
            ? {
                ...item,
                package_name: order.package_name,
                points: order.points,
                amount_yuan: order.amount_yuan,
                channel_label: order.channel_label,
              }
            : item,
        );
      }
      setPending(alive);
      if (paid) {
        void refreshUser();
        reload();
      }
    } finally {
      setChecking(false);
    }
  }, [userId, refreshUser, reload]);

  useEffect(() => {
    void refreshPending();
  }, [refreshPending]);

  const orders = data?.list ?? [];
  const totalPages = Math.max(1, data?.total_pages ?? 1);

  return (
    <div>
      <AccountHeading
        title="订单记录"
        description="待支付订单可继续完成支付；已到账充值记录来自点数流水。"
        action={
          <Button variant="brand" size="md" onClick={() => setPurchaseOpen(true)}>
            去充值
          </Button>
        }
      />

      {pending.length ? (
        <AccountPanel
          className="mb-4"
          title="待支付订单"
          description="关闭支付弹窗后，仍可在这里继续支付。"
          action={
            <Button variant="soft" size="sm" disabled={checking} onClick={() => void refreshPending()}>
              {checking ? "刷新中…" : "刷新状态"}
            </Button>
          }
        >
          <ul className="divide-y divide-hairline">
            {pending.map((item) => (
              <li key={item.order_no} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium text-ink-strong">
                    {item.package_name} · {formatPoints(item.points)} 点
                  </p>
                  <p className="mt-1 text-[11px] text-ink-dim">
                    订单号 {item.order_no}
                    {item.channel_label ? ` · ${item.channel_label}` : ""} · ¥{item.amount_yuan}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-warning-soft px-2.5 py-0.5 text-[11px] text-warning">待支付</span>
                  <Button
                    variant="brand"
                    size="sm"
                    onClick={() => {
                      setResumeNo(item.order_no);
                      setDialogOpen(true);
                    }}
                  >
                    继续支付
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </AccountPanel>
      ) : null}

      <AccountPanel bodyClassName="pt-2">
        {loading && orders.length === 0 ? (
          <div className="space-y-2">
            {[0, 1, 2].map((item) => (
              <Skeleton key={item} className="h-16 w-full" />
            ))}
          </div>
        ) : error && orders.length === 0 ? (
          <div className="rounded-[12px] border border-dashed border-danger/30 bg-danger-soft/40 px-5 py-6 text-center">
            <p className="text-[13px] text-ink-muted">{error}</p>
            <Button variant="soft" size="md" className="mt-3" onClick={reload}>
              重试
            </Button>
          </div>
        ) : orders.length === 0 ? (
          <Empty
            title="暂无充值订单"
            description="完成充值后，订单会出现在这里；也可以先使用卡密兑换点数。"
            action={
              <Link href="/account/redeem" className="text-[12px] text-brand-strong">
                去兑换卡密 →
              </Link>
            }
          />
        ) : (
          <ul className="divide-y divide-hairline">
            {orders.map((order) => (
              <li key={order.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium text-ink-strong">
                    {order.ref_id ? `订单号 ${order.ref_id}` : pointSceneLabel(order.scene)}
                  </p>
                  <p className="mt-1 text-[11px] text-ink-dim">
                    {order.remark || pointSceneLabel(order.scene)} · {formatTime(order.create_time)}
                  </p>
                </div>
                <div className="flex items-center gap-4">
                  <div className="text-right">
                    <p className="text-[14px] font-semibold text-success">+{formatPoints(order.points)}</p>
                    <p className="mt-1 text-[11px] text-ink-dim">余额 {formatPoints(order.balance)}</p>
                  </div>
                  <span className="rounded-full bg-success-soft px-2.5 py-0.5 text-[11px] text-success">已到账</span>
                </div>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4 text-[12px] text-ink-muted">
          <span>
            第 {data?.page ?? page} / {totalPages} 页
          </span>
          <div className="flex gap-2">
            <Button variant="soft" size="sm" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>
              上一页
            </Button>
            <Button
              variant="soft"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((value) => value + 1)}
            >
              下一页
            </Button>
          </div>
        </div>
      </AccountPanel>

      <PurchaseDialog open={purchaseOpen} onClose={() => setPurchaseOpen(false)} />
      <PurchaseDialog
        open={dialogOpen}
        resumeOrderNo={resumeNo}
        onClose={() => {
          setDialogOpen(false);
          void refreshPending();
          reload();
        }}
      />
    </div>
  );
}
