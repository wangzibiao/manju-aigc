"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  createPackageOrder,
  errorMessage,
  formatPrice,
  paymentMethods,
  paymentOrder,
  type PaymentMethod,
  type PaymentOrder,
} from "@/lib/api";
import { removePendingOrder, upsertPendingOrder } from "@/lib/pending-orders";
import { useAuth, useSite } from "./providers";

function isClosedStatus(status: string): boolean {
  return status === "cancelled" || status === "expired" || status === "failed";
}

function statusText(status: string): string {
  if (status === "paid") return "已支付";
  if (status === "pending") return "等待支付";
  if (status === "cancelled") return "已取消";
  if (status === "expired") return "已过期";
  if (status === "failed") return "支付失败";
  return status;
}

export function PurchaseDialog({
  open,
  onClose,
  initialPackageId,
  resumeOrderNo,
}: {
  open: boolean;
  onClose: () => void;
  initialPackageId?: number;
  resumeOrderNo?: string;
}) {
  const { packages } = useSite();
  const { user, requireLogin, refreshUser } = useAuth();
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [selectedId, setSelectedId] = useState<number>(initialPackageId ?? 0);
  const [channel, setChannel] = useState("");
  const [order, setOrder] = useState<PaymentOrder | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [resuming, setResuming] = useState(false);
  const userIdRef = useRef(user?.id ?? 0);

  useEffect(() => {
    userIdRef.current = user?.id ?? 0;
  }, [user]);

  useEffect(() => {
    if (!open) return;
    setOrder(null);
    setMessage("");
    setSelectedId(initialPackageId ?? packages[0]?.id ?? 0);
    if (resumeOrderNo) {
      setResuming(true);
      void paymentOrder(resumeOrderNo)
        .then((next) => {
          setOrder(next);
          if (next.status === "paid") {
            if (userIdRef.current) removePendingOrder(userIdRef.current, next.order_no);
            void refreshUser();
          }
        })
        .catch((error) => setMessage(errorMessage(error)))
        .finally(() => setResuming(false));
      return;
    }
    setResuming(false);
    void paymentMethods()
      .then((items) => {
        setMethods(items);
        setChannel(items[0]?.key ?? "");
      })
      .catch((error) => setMessage(errorMessage(error)));
  }, [open, initialPackageId, resumeOrderNo, packages, refreshUser]);

  useEffect(() => {
    if (!order) return;
    if (order.status === "paid" || isClosedStatus(order.status)) return;
    const timer = window.setInterval(() => {
      void paymentOrder(order.order_no)
        .then((next) => {
          setOrder(next);
          if (next.status === "paid") {
            if (userIdRef.current) removePendingOrder(userIdRef.current, next.order_no);
            void refreshUser();
          } else if (isClosedStatus(next.status)) {
            if (userIdRef.current) removePendingOrder(userIdRef.current, next.order_no);
          }
        })
        .catch(() => undefined);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [order, refreshUser]);

  if (!open) return null;

  const selected = packages.find((item) => item.id === selectedId) ?? packages[0];
  const qrValue = order ? order.qr_code || order.pay_url : "";

  async function handleCreate() {
    if (!requireLogin()) return;
    if (!selected) {
      setMessage("暂无可购买的套餐");
      return;
    }
    if (!channel) {
      setMessage("请选择支付方式");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const created = await createPackageOrder(selected.id, channel);
      setOrder(created);
      if (created.status !== "paid" && userIdRef.current) {
        upsertPendingOrder(userIdRef.current, created);
      }
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#0f172a]/50 px-4 backdrop-blur-[3px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="购买点数"
        className="relative max-h-[92vh] w-full max-w-[520px] overflow-y-auto rounded-[18px] bg-surface p-7 shadow-[0_30px_90px_rgba(15,23,42,0.3)]"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭"
          className="absolute right-5 top-5 flex h-8 w-8 items-center justify-center rounded-full border border-hairline text-[14px] text-[#5a6475]"
        >
          ×
        </button>
        <h2 className="text-[20px] font-semibold text-ink-strong">购买点数</h2>
        <p className="mt-1 text-[12px] text-ink-muted">
          {user ? `当前剩余 ${user.points} 点` : "登录后购买的点数将充入你的账号"}
        </p>

        {resuming ? (
          <div className="mt-8 space-y-2">
            <div className="h-4 w-32 animate-pulse rounded bg-[#eef2f7]" />
            <div className="h-24 w-full animate-pulse rounded-[12px] bg-[#eef2f7]" />
          </div>
        ) : order && order.status === "paid" ? (
          <div className="mt-6 text-center">
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-success-soft text-[24px] font-semibold text-success">
              ✓
            </span>
            <h3 className="mt-4 text-[18px] font-semibold text-ink-strong">支付成功，点数已到账</h3>
            <p className="mt-2 text-[13px] text-ink-muted">
              {order.package_name} · 增加 {order.points} 点
            </p>
            <p className="mt-1 text-[12px] text-ink-dim">
              当前余额 {user ? `${user.points} 点` : "刷新中…"} · 订单号 {order.order_no}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <Link
                href="/account/points"
                onClick={onClose}
                className="flex h-10 items-center justify-center rounded-[8px] border border-hairline px-4 text-[13px] text-ink"
              >
                查看点数流水
              </Link>
              <button
                type="button"
                onClick={onClose}
                className="h-10 rounded-[8px] bg-[linear-gradient(100deg,#ff8a2b,#fb4512)] px-5 text-[13px] font-medium text-white"
              >
                完成
              </button>
            </div>
          </div>
        ) : order ? (
          <div className="mt-5 rounded-[12px] border border-hairline bg-surface-muted p-5">
            <div className="flex items-center justify-between text-[13px]">
              <span className="text-ink-muted">订单号</span>
              <span className="font-mono text-[12px] text-ink-strong">{order.order_no}</span>
            </div>
            <div className="mt-2 flex items-center justify-between text-[13px]">
              <span className="text-ink-muted">套餐</span>
              <span className="text-ink-strong">
                {order.package_name} · {order.points} 点
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between text-[13px]">
              <span className="text-ink-muted">金额</span>
              <strong className="text-brand">¥{order.amount_yuan}</strong>
            </div>
            <div className="mt-2 flex items-center justify-between text-[13px]">
              <span className="text-ink-muted">状态</span>
              <span className={order.status === "paid" ? "text-success" : "text-[#f59e0b]"}>
                {statusText(order.status)}
              </span>
            </div>

            {isClosedStatus(order.status) ? (
              <div className="mt-4 rounded-[10px] bg-warning-soft px-4 py-3 text-[12px] leading-5 text-warning">
                该订单已结束，无法继续支付。你可以重新选择套餐下单。
              </div>
            ) : (
              <>
                {order.pay_url ? (
                  <a
                    href={order.pay_url}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-4 flex h-10 items-center justify-center rounded-[8px] bg-[linear-gradient(100deg,#ff8a2b,#fb4512)] text-[13px] font-medium text-white"
                  >
                    打开 {order.channel_label || "支付"} 页面
                  </a>
                ) : null}
                {qrValue ? (
                  <div className="mt-4 flex flex-col items-center">
                    <div className="rounded-[10px] border border-hairline bg-surface p-3">
                      <QRCodeSVG value={qrValue} size={168} level="M" marginSize={2} />
                    </div>
                    <p className="mt-2 text-[12px] text-ink-muted">
                      请使用 {order.channel_label || "支付"} 扫码支付
                    </p>
                    <p className="mt-1 break-all text-[10px] text-ink-dim">{qrValue}</p>
                  </div>
                ) : (
                  <p className="mt-4 text-[12px] text-ink-dim">请在支付页面完成付款，完成后订单状态会自动更新。</p>
                )}
                <p className="mt-3 text-center text-[11px] text-ink-dim">支付状态每 3 秒自动刷新，关闭弹窗后可到订单记录继续支付。</p>
              </>
            )}

            <div className="mt-3 flex gap-2">
              {isClosedStatus(order.status) ? (
                <button
                  type="button"
                  onClick={() => {
                    setOrder(null);
                    setMessage("");
                  }}
                  className="h-9 flex-1 rounded-[8px] bg-brand-soft text-[12px] text-brand"
                >
                  重新选择套餐
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    void paymentOrder(order.order_no)
                      .then((next) => {
                        setOrder(next);
                        if (next.status === "paid") {
                          if (userIdRef.current) removePendingOrder(userIdRef.current, next.order_no);
                          void refreshUser();
                        }
                      })
                      .catch((error) => setMessage(errorMessage(error)))
                  }
                  className="h-9 flex-1 rounded-[8px] border border-hairline text-[12px] text-ink"
                >
                  立即刷新支付状态
                </button>
              )}
            </div>
            {message ? <p className="mt-3 text-[12px] text-danger">{message}</p> : null}
          </div>
        ) : (
          <>
            <div className="mt-5 grid gap-2.5">
              {packages.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className={`flex items-center justify-between rounded-[10px] border px-4 py-3 text-left transition ${
                    item.id === selectedId
                      ? "border-brand bg-brand-soft"
                      : "border-hairline bg-surface hover:border-brand/40"
                  }`}
                >
                  <span>
                    <strong className="block text-[14px] text-ink-strong">
                      {item.name}
                      {item.recommended ? (
                        <span className="ml-1.5 rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand">推荐</span>
                      ) : null}
                    </strong>
                    <span className="text-[11px] text-ink-muted">
                      {item.points} 点
                      {Number(item.bonus_points ?? 0) > 0 ? `（赠 ${item.bonus_points} 点）` : ""}
                      {Number(item.valid_days ?? 0) > 0 ? ` · 有效期 ${item.valid_days} 天` : ""}
                    </span>
                  </span>
                  <span className="text-[15px] font-semibold text-brand">{formatPrice(item.price)}</span>
                </button>
              ))}
            </div>

            <div className="mt-4">
              <p className="text-[12px] text-ink-muted">支付方式</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {methods.map((method) => (
                  <button
                    key={method.key}
                    type="button"
                    onClick={() => setChannel(method.key)}
                    className={`rounded-[8px] border px-3 py-2 text-left text-[12px] ${
                      channel === method.key
                        ? "border-brand bg-brand-soft text-brand"
                        : "border-hairline text-ink"
                    }`}
                  >
                    <span className="block font-medium">{method.label}</span>
                    {method.desc ? <span className="mt-0.5 block text-[10px] text-ink-dim">{method.desc}</span> : null}
                  </button>
                ))}
                {!methods.length ? <span className="text-[12px] text-ink-dim">暂无可用支付方式</span> : null}
              </div>
            </div>

            {message ? <p className="mt-3 text-[12px] text-danger">{message}</p> : null}

            <button
              type="button"
              onClick={() => void handleCreate()}
              disabled={busy || !selected}
              className="mt-5 h-11 w-full rounded-[9px] bg-[linear-gradient(100deg,#ff8a2b,#fb4512)] text-[14px] font-semibold text-white shadow-[0_12px_26px_rgba(251,90,20,0.25)] disabled:opacity-60"
            >
              {busy ? "正在创建订单…" : selected ? `支付 ${formatPrice(selected.price)}` : "暂无可购套餐"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
