"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

import { AccountHeading, AccountPanel } from "@/components/sites/account/AccountUI";
import { useAuth } from "@/components/sites/manju/providers";
import { Button } from "@/components/ui/button";
import { errorMessage, formatPoints } from "@/lib/api";

export default function AccountRedeemPage() {
  const { redeem, refreshUser } = useAuth();
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ points: number; balance: number } | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = code.trim();
    if (!value) {
      setError("请输入卡密");
      return;
    }
    setSubmitting(true);
    setError("");
    setResult(null);
    try {
      const redeemed = await redeem(value);
      setResult({ points: redeemed.points, balance: redeemed.user_points });
      setCode("");
      void refreshUser();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <AccountHeading title="卡密兑换" description="输入卡密后将点数充入当前账号，兑换后不可撤回。" />

      <div className="grid gap-4 lg:grid-cols-[1fr_0.85fr]">
        <AccountPanel title="兑换卡密">
          <form onSubmit={handleSubmit} className="space-y-4">
            <label className="block">
              <span className="text-[12px] text-ink-muted">卡密</span>
              <input
                value={code}
                onChange={(event) => setCode(event.target.value)}
                placeholder="请输入卡密，例如 MJ-XXXX-XXXX"
                autoComplete="off"
                className="mt-2 h-11 w-full rounded-[10px] border border-hairline bg-surface px-3.5 text-[14px] tracking-wide text-ink-strong outline-none transition focus:border-brand/60 focus:ring-3 focus:ring-brand/15"
              />
            </label>
            {error ? <p className="text-[12px] text-danger">{error}</p> : null}
            {result ? (
              <div className="rounded-[12px] border border-success/20 bg-success-soft px-4 py-3 text-[13px] text-success">
                兑换成功，本次增加 {formatPoints(result.points)} 点，当前余额 {formatPoints(result.balance)} 点。
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" variant="brand" size="md" disabled={submitting}>
                {submitting ? "兑换中…" : "立即兑换"}
              </Button>
              <Link href="/account/points" className="text-[12px] text-brand-strong">
                查看点数流水 →
              </Link>
            </div>
          </form>
        </AccountPanel>

        <AccountPanel title="兑换说明">
          <ul className="space-y-2 text-[12px] leading-6 text-ink-muted">
            <li>1. 卡密由平台或代理发放，请确认来源可靠。</li>
            <li>2. 每张卡密仅可使用一次，兑换后点数立即到账。</li>
            <li>3. 卡密已使用、已作废或输入错误时会提示失败原因。</li>
            <li>4. 如遇卡密异常，请联系在线客服处理。</li>
          </ul>
        </AccountPanel>
      </div>
    </div>
  );
}
