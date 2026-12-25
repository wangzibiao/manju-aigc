"use client";

import Link from "next/link";

import { useSite } from "./providers";

const CLIENTS = [
  {
    key: "download_windows_url",
    badge: "WIN",
    title: "Windows 客户端",
    desc: "支持 Windows 10/11，适合批量解析与长时间挂机生成。",
    action: "下载 Windows 版",
  },
  {
    key: "download_mac_url",
    badge: "MAC",
    title: "macOS 客户端",
    desc: "支持 Apple 芯片与 Intel 芯片，安装后登录账号即可使用。",
    action: "下载 macOS 版",
  },
  {
    key: "download_android_url",
    badge: "APK",
    title: "Android 客户端",
    desc: "适合移动端随时查看任务进度与下载生成结果。",
    action: "下载 Android 版",
  },
  {
    key: "download_ios_url",
    badge: "iOS",
    title: "iOS 客户端",
    desc: "通过 TestFlight 或 App Store 安装，具体以管理员配置为准。",
    action: "前往下载",
  },
] as const;

export function DownloadCenter() {
  const { config } = useSite();

  return (
    <main className="bg-[#f6f8fc] pb-16">
      <section className="mx-auto max-w-[1200px] px-5 pt-10">
        <p className="text-[12px] font-semibold uppercase tracking-[0.28em] text-[#7c3aed]">客户端下载</p>
        <h1 className="mt-3 text-[30px] font-bold leading-tight text-[#151b2e] sm:text-[36px]">
          在桌面和手机上使用工作台
        </h1>
        <p className="mt-3 max-w-[760px] text-[14px] leading-7 text-[#5b6475]">
          {config.download_note ||
            "客户端与网页端共用同一账号与点数。未发布对应平台时可以先使用网页端，所有功能保持一致。"}
        </p>
      </section>

      <section className="mx-auto mt-8 max-w-[1200px] px-5">
        <div className="grid gap-4 md:grid-cols-2">
          {CLIENTS.map((client) => {
            const url = config[client.key];
            return (
              <div key={client.key} className="rounded-[16px] border border-[#e9edf3] bg-white p-6">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="grid h-11 w-11 place-items-center rounded-[12px] bg-[#f1ebff] text-[12px] font-bold text-[#7c3aed]">
                      {client.badge}
                    </span>
                    <div>
                      <p className="text-[15px] font-semibold text-[#151b2e]">{client.title}</p>
                      <p className="mt-1 text-[12px] text-[#98a2b3]">
                        {url ? "已发布，可直接下载" : "暂未发布"}
                      </p>
                    </div>
                  </div>
                  {url ? (
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 rounded-full bg-[#7c3aed] px-4 py-2 text-[12px] font-medium text-white transition hover:bg-[#6d28d9]"
                    >
                      {client.action}
                    </a>
                  ) : (
                    <span className="shrink-0 rounded-full border border-dashed border-[#d9e0ea] px-4 py-2 text-[12px] text-[#98a2b3]">
                      敬请期待
                    </span>
                  )}
                </div>
                <p className="mt-4 text-[12px] leading-6 text-[#5b6475]">{client.desc}</p>
              </div>
            );
          })}
        </div>

        <div className="mt-6 rounded-[16px] border border-[#e9edf3] bg-white p-6">
          <p className="text-[14px] font-semibold text-[#151b2e]">没有找到适合的版本？</p>
          <p className="mt-2 text-[12px] leading-6 text-[#5b6475]">
            客户端下载地址由管理员在后台「系统配置 · 客户端下载」中维护。急需使用可直接打开网页端，
            或通过问题反馈联系我们获取安装包。
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              href="/console"
              className="rounded-full bg-[#7c3aed] px-5 py-2.5 text-[13px] font-medium text-white transition hover:bg-[#6d28d9]"
            >
              打开网页端
            </Link>
            <Link
              href="/tickets"
              className="rounded-full border border-[#d9e0ea] bg-white px-5 py-2.5 text-[13px] font-medium text-[#3d4655] transition hover:border-[#7c3aed] hover:text-[#7c3aed]"
            >
              提交问题反馈
            </Link>
            <Link
              href="/help"
              className="rounded-full border border-[#d9e0ea] bg-white px-5 py-2.5 text-[13px] font-medium text-[#3d4655] transition hover:border-[#7c3aed] hover:text-[#7c3aed]"
            >
              查看帮助中心
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
