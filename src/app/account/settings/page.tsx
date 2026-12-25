"use client";

import { useState, type FormEvent } from "react";

import { AccountHeading, AccountPanel } from "@/components/sites/account/AccountUI";
import { useAuth } from "@/components/sites/manju/providers";
import { Button } from "@/components/ui/button";
import { errorMessage, formatPoints, updateProfile } from "@/lib/api";

export default function AccountSettingsPage() {
  const { user, refreshUser } = useAuth();
  const [nickname, setNickname] = useState(user?.nickname || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  if (!user) return null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = nickname.trim();
    if (!value) {
      setError("昵称不能为空");
      return;
    }
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      await updateProfile(value);
      await refreshUser();
      setSaved(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <AccountHeading title="资料与密码" description="维护账号资料，查看账号与安全信息。" />

      <div className="grid gap-4 lg:grid-cols-2">
        <AccountPanel title="基本资料">
          <form onSubmit={handleSubmit} className="space-y-4">
            <label className="block">
              <span className="text-[12px] text-ink-muted">昵称</span>
              <input
                value={nickname}
                onChange={(event) => setNickname(event.target.value)}
                placeholder="请输入昵称"
                className="mt-2 h-11 w-full rounded-[10px] border border-hairline bg-surface px-3.5 text-[14px] text-ink-strong outline-none transition focus:border-brand/60 focus:ring-3 focus:ring-brand/15"
              />
            </label>
            {error ? <p className="text-[12px] text-danger">{error}</p> : null}
            {saved ? <p className="text-[12px] text-success">昵称已更新</p> : null}
            <Button type="submit" variant="brand" size="md" disabled={saving}>
              {saving ? "保存中…" : "保存修改"}
            </Button>
          </form>
        </AccountPanel>

        <AccountPanel title="账号信息">
          <dl className="space-y-3 text-[13px]">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-muted">登录账号</dt>
              <dd className="truncate text-ink">{user.mobile || user.username}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-muted">用户 ID</dt>
              <dd className="text-ink">{user.id}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-muted">当前点数</dt>
              <dd className="font-medium text-ink-strong">{formatPoints(user.points)} 点</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-muted">邮箱</dt>
              <dd className="truncate text-ink">{user.email || "未绑定"}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-muted">微信</dt>
              <dd className="text-ink">{user.wechat_openid ? "已绑定" : "未绑定"}</dd>
            </div>
          </dl>
        </AccountPanel>
      </div>

      <AccountPanel
        className="mt-4"
        title="登录密码"
        description="密码修改暂未开放自助入口，避免账号安全风险。"
      >
        <p className="text-[12px] leading-6 text-ink-muted">
          如需重置密码，请通过右下角在线客服或帮助中心联系平台，验证账号归属后由客服协助处理。
        </p>
      </AccountPanel>
    </div>
  );
}
