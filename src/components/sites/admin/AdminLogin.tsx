"use client";

import Link from "next/link";
import { useState } from "react";
import { assetUrl, errorMessage } from "@/lib/api/client";
import { adminLogin, setAdminToken, setCachedAdmin, type AdminLoginResult } from "@/lib/api/admin";
import { useSite } from "../manju/providers";

export function AdminLogin({ onSuccess }: { onSuccess: (result: AdminLoginResult) => void }) {
  const { config } = useSite();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!username.trim() || !password) {
      setError("请输入管理员账号和密码");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const result = await adminLogin(username.trim(), password);
      setAdminToken(result.token);
      setCachedAdmin(result.admin);
      onSuccess(result);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="login-screen admin-login-screen">
      <section className="login-panel">
        <div className="login-intro">
          <Link className="login-brand" href="/console">
            <span className="login-logo">
              {config?.logo_url ? (
                <img src={assetUrl(config.logo_url)} alt="Logo" />
              ) : (
                (config?.logo_text || "YM").slice(0, 2)
              )}
            </span>
            <strong>{config?.brand_name || "屾哥漫剧带货"}</strong>
          </Link>
          <p className="eyebrow">ADMIN CONSOLE</p>
          <h1>运营管理后台</h1>
          <p className="muted">内容、用户、交易及系统配置统一管理。</p>
          <div className="login-highlights" aria-label="后台能力">
            <span>漫剧创作</span>
            <span>案例视频</span>
            <span>商品脚本</span>
            <span>小程序发布</span>
          </div>
          <div className="login-showcase" aria-hidden="true">
            <div className="login-metric">
              <span>内容资产</span>
              <strong>漫剧模板 / 案例库 / 商品脚本</strong>
            </div>
            <div className="login-status-grid">
              <span>任务监控</span>
              <span>OSS 归档</span>
              <span>小程序发布</span>
            </div>
          </div>
        </div>
        <form className="login-form" autoComplete="off" onSubmit={handleSubmit}>
          <div className="login-form-head">
            <span>Operator Login</span>
            <h2>进入运营后台</h2>
          </div>
          <label>
            账号
            <input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="请输入管理员账号"
              autoComplete="off"
              autoFocus
            />
          </label>
          <label>
            密码
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="请输入登录密码"
              autoComplete="current-password"
            />
          </label>
          {error ? <p className="error">{error}</p> : null}
          <button className="primary wide" type="submit" disabled={submitting}>
            {submitting ? "登录中..." : "进入后台"}
          </button>
        </form>
      </section>
    </main>
  );
}
