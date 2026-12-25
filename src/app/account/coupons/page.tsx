"use client";

import { useState } from "react";

import {
  AccountHeading,
  AccountPanel,
  useAccountLoad,
} from "@/components/sites/account/AccountUI";
import { useAuth } from "@/components/sites/manju/providers";
import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";
import {
  claimMemberCoupon,
  errorMessage,
  formatTime,
  memberCouponClaims,
  memberCoupons,
  type MemberCoupon,
  type MemberCouponClaim,
} from "@/lib/api";

const CLAIM_STATUS_LABELS: Record<string, string> = {
  claimed: "待使用",
  used: "已核销",
  void: "已作废",
};

function couponValue(coupon: MemberCoupon): string {
  return coupon.type === "points" ? `${coupon.value} 点` : `${coupon.value}%`;
}

function validity(coupon: MemberCoupon): string {
  if (!coupon.startTime && !coupon.endTime) return "长期有效";
  if (coupon.startTime && coupon.endTime) return `${formatTime(coupon.startTime)} 至 ${formatTime(coupon.endTime)}`;
  if (coupon.endTime) return `有效期至 ${formatTime(coupon.endTime)}`;
  return `${formatTime(coupon.startTime)} 起可用`;
}

export default function AccountCouponsPage() {
  const { user, requireLogin } = useAuth();
  const { data: coupons, loading, error, reload } = useAccountLoad(() => memberCoupons(), [user?.id]);
  const { data: claims, loading: claimsLoading, reload: reloadClaims } = useAccountLoad(
    () => (user ? memberCouponClaims() : Promise.resolve([] as MemberCouponClaim[])),
    [user?.id],
  );
  const [claimingId, setClaimingId] = useState(0);
  const [message, setMessage] = useState("");

  async function handleClaim(coupon: MemberCoupon) {
    if (!requireLogin()) return;
    setClaimingId(coupon.id);
    setMessage("");
    try {
      await claimMemberCoupon(coupon.id);
      setMessage(`已领取「${coupon.name}」，核销时出示账户 ID 即可。`);
      reload();
      reloadClaims();
    } catch (cause) {
      setMessage(errorMessage(cause));
    } finally {
      setClaimingId(0);
    }
  }

  return (
    <div>
      <AccountHeading
        title="优惠券"
        description="领取平台活动优惠券，核销记录可在本页查看。"
        action={
          <Button variant="soft" size="md" onClick={() => { reload(); reloadClaims(); }}>
            刷新
          </Button>
        }
      />

      {message ? (
        <div className="mb-4 rounded-[12px] border border-brand/20 bg-brand-soft px-4 py-3 text-[13px] text-brand-strong">
          {message}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <AccountPanel title="可领取优惠券" description="活动期内每张券限领一次。">
          {error ? <p className="text-[12px] text-danger">{error}</p> : null}
          {loading ? (
            <p className="text-[12px] text-ink-muted">加载中…</p>
          ) : coupons && coupons.length > 0 ? (
            <div className="grid gap-3">
              {coupons.map((coupon) => (
                <article
                  key={coupon.id}
                  className="flex items-center justify-between gap-4 rounded-[12px] border border-hairline bg-surface px-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-medium text-ink-strong">{coupon.name}</p>
                    <p className="mt-1 text-[12px] text-ink-muted">
                      {coupon.thresholdCents > 0
                        ? `满 ¥${(coupon.thresholdCents / 100).toFixed(2)} 可用`
                        : "无门槛"}
                      {" · "}
                      {coupon.total > 0 ? `剩余 ${Math.max(0, coupon.total - coupon.used)} 张` : "不限量"}
                    </p>
                    <p className="mt-1 text-[11px] text-ink-dim">{validity(coupon)}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-[24px] font-bold text-brand-strong">{couponValue(coupon)}</p>
                    <Button
                      variant="brand"
                      size="sm"
                      className="mt-1"
                      disabled={claimingId === coupon.id}
                      onClick={() => void handleClaim(coupon)}
                    >
                      {claimingId === coupon.id ? "领取中…" : user ? "立即领取" : "登录领取"}
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <Empty title="暂无可领取的优惠券" description="有新活动时会展示在这里。" />
          )}
        </AccountPanel>

        <AccountPanel title="我的优惠券" description="领取后在活动核销时出示账户 ID。">
          {!user ? (
            <p className="text-[12px] text-ink-muted">登录后查看已领取的优惠券。</p>
          ) : claimsLoading ? (
            <p className="text-[12px] text-ink-muted">加载中…</p>
          ) : claims && claims.length > 0 ? (
            <div className="grid gap-3">
              {claims.map((claim) => (
                <article
                  key={claim.id}
                  className="flex items-center justify-between gap-3 rounded-[12px] border border-hairline bg-surface px-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium text-ink-strong">{claim.couponName}</p>
                    <p className="mt-1 text-[11px] text-ink-dim">领取时间 {formatTime(claim.createTime)}</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-surface-muted px-2.5 py-1 text-[11px] text-ink-muted">
                    {CLAIM_STATUS_LABELS[claim.status] ?? claim.status}
                  </span>
                </article>
              ))}
            </div>
          ) : (
            <Empty title="还没有领取优惠券" description="领取后可在此查看使用状态。" />
          )}
        </AccountPanel>
      </div>
    </div>
  );
}
