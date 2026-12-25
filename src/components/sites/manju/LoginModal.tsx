"use client";

import { useEffect, useState, type FormEvent } from "react";
import { errorMessage } from "@/lib/api";
import { useAuth } from "./providers";

export function GlobalLoginModal() {
  const { loginOpen } = useAuth();
  if (!loginOpen) return null;
  return <LoginModal />;
}

export function LoginModal() {
  const { closeLogin, login, register, loginMode, setLoginMode } = useAuth();
  const [account, setAccount] = useState("");
  const [password, setPassword] = useState("");
  const [nickname, setNickname] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeLogin();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeLogin]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!/^1\d{10}$/.test(account.trim())) {
      setError("账号必须为 11 位手机号");
      return;
    }
    if (password.length < 6) {
      setError("密码至少 6 位");
      return;
    }
    setSubmitting(true);
    try {
      if (loginMode === "login") {
        await login(account.trim(), password);
      } else {
        await register(account.trim(), password, nickname.trim());
      }
    } catch (submitError) {
      setError(errorMessage(submitError));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/45 px-4 backdrop-blur-[3px]">
      <div className="relative w-full max-w-[460px] rounded-[20px] bg-white p-8 shadow-[0_30px_90px_rgba(15,23,42,0.28)]">
        <button
          type="button"
          onClick={closeLogin}
          aria-label="关闭"
          className="absolute right-6 top-6 flex h-9 w-9 items-center justify-center rounded-full border border-[#dbe3ee] text-[15px] text-[#5a6475] transition hover:bg-[#f4f7fb]"
        >
          ×
        </button>

        <span className="inline-flex rounded-full border border-[#c9f1e3] bg-[#effcf7] px-3 py-1 text-[11px] font-semibold tracking-[0.18em] text-[#12b76a]">
          USER ACCOUNT
        </span>

        <h1 className="mt-4 text-[30px] font-bold tracking-tight text-[#0f172a]">
          {loginMode === "login" ? "登录账号" : "注册账号"}
        </h1>
        <p className="mt-2 max-w-[330px] text-[14px] leading-6 text-[#667085]">
          {loginMode === "login"
            ? "登录后可使用解析、改写、视频生成和图片生成能力。"
            : "使用手机号注册，注册即赠送体验点数。"}
        </p>

        <form className="mt-7" onSubmit={handleSubmit}>
          <label className="text-[13px] font-medium text-[#5a6475]" htmlFor="account">
            手机号
          </label>
          <input
            id="account"
            value={account}
            onChange={(event) => setAccount(event.target.value)}
            inputMode="tel"
            autoComplete="username"
            placeholder="请输入 11 位手机号"
            className="mt-2 h-11 w-full rounded-[10px] border border-[#d9e2ee] bg-white px-3.5 text-[14px] text-[#0f172a] outline-none placeholder:text-[#98a2b3] focus:border-[#f97316]"
          />

          {loginMode === "register" ? (
            <>
              <label className="mt-4 block text-[13px] font-medium text-[#5a6475]" htmlFor="nickname">
                昵称（可选）
              </label>
              <input
                id="nickname"
                value={nickname}
                onChange={(event) => setNickname(event.target.value)}
                placeholder="请输入昵称"
                className="mt-2 h-11 w-full rounded-[10px] border border-[#d9e2ee] bg-white px-3.5 text-[14px] text-[#0f172a] outline-none placeholder:text-[#98a2b3] focus:border-[#f97316]"
              />
            </>
          ) : null}

          <label className="mt-4 block text-[13px] font-medium text-[#5a6475]" htmlFor="password">
            密码
          </label>
          <input
            id="password"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete={loginMode === "login" ? "current-password" : "new-password"}
            placeholder="至少 6 位"
            className="mt-2 h-11 w-full rounded-[10px] border border-[#d9e2ee] bg-white px-3.5 text-[14px] text-[#0f172a] outline-none placeholder:text-[#98a2b3] focus:border-[#f97316]"
          />

          {error ? <p className="mt-3 text-[12px] text-[#e5484d]">{error}</p> : null}

          <button
            type="submit"
            disabled={submitting}
            className="mt-6 h-11 w-full rounded-[10px] bg-[linear-gradient(100deg,#ff8a2b,#fb4512)] text-[15px] font-semibold text-white shadow-[0_12px_26px_rgba(251,90,20,0.28)] transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? "请稍候…" : loginMode === "login" ? "登录" : "注册并登录"}
          </button>
        </form>

        <div className="mt-4 flex justify-center">
          <button
            type="button"
            onClick={() => {
              setError("");
              setLoginMode(loginMode === "login" ? "register" : "login");
            }}
            className="rounded-full border border-[#c9f1e3] bg-[#f2fdf9] px-5 py-2 text-[13px] text-[#12b76a] transition hover:bg-[#e7fbf3]"
          >
            {loginMode === "login" ? "没有账号，去注册" : "已有账号，去登录"}
          </button>
        </div>
      </div>
    </div>
  );
}
