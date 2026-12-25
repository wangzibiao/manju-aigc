import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "页面不存在 · 屾哥漫剧带货",
};

const primaryLink =
  "inline-flex h-10 items-center justify-center rounded-[8px] bg-[linear-gradient(135deg,#ff8a3c,#fb4512)] px-5 text-[13px] font-medium text-white shadow-[0_10px_24px_rgba(251,90,20,0.28)] transition hover:brightness-105";
const secondaryLink =
  "inline-flex h-10 items-center justify-center rounded-[8px] border border-hairline bg-surface px-5 text-[13px] font-medium text-ink transition hover:bg-surface-muted";

const links = [
  { href: "/", label: "返回首页" },
  { href: "/console/", label: "进入工作台" },
  { href: "/help/", label: "帮助中心" },
];

export default function NotFound() {
  return (
    <main className="grid min-h-screen place-items-center bg-surface-muted px-5 py-16">
      <section className="w-full max-w-[520px] rounded-[16px] border border-hairline bg-surface p-8 text-center shadow-card">
        <p className="text-[64px] font-black leading-none tracking-tight text-brand">404</p>
        <h1 className="mt-4 text-[20px] font-semibold text-ink-strong">页面不存在或已被移动</h1>
        <p className="mt-2 text-[13px] leading-6 text-ink-muted">
          你访问的地址可能已失效，也可能是链接输入有误。可以从下面重新进入。
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link href={links[0].href} className={primaryLink}>
            {links[0].label}
          </Link>
          {links.slice(1).map((item) => (
            <Link key={item.href} href={item.href} className={secondaryLink}>
              {item.label}
            </Link>
          ))}
        </div>
      </section>
    </main>
  );
}
