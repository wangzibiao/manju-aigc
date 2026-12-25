import Link from "next/link";
import { BrandLogo } from "./BrandLogo";
import { footerColumns } from "./data";

const socials = ["微", "微", "抖", "B"];

export function HomeFooter() {
  return (
    <footer className="border-t border-[var(--home-line)] bg-[#080714]">
      <div className="mx-auto max-w-[1240px] px-6 py-14">
        <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr_1fr]">
          <div>
            <BrandLogo />
            <p className="mt-4 max-w-[220px] text-[13px] leading-6 text-[#a79cc2]">
              让每个人都能轻松创作。AI 是工具，你才是创作者。
            </p>
            <div className="mt-5 flex gap-2">
              {socials.map((s, i) => (
                <span
                  key={`${s}-${i}`}
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--home-line)] text-[11px] text-[#b9b0cf]"
                >
                  {s}
                </span>
              ))}
            </div>
          </div>

          {footerColumns.map((col) => (
            <div key={col.title}>
              <h3 className="text-[13px] font-semibold text-white">{col.title}</h3>
              <ul className="mt-4 space-y-2.5 text-[13px] text-[#a79cc2]">
                {col.items.map((item) => (
                  <li key={item}>
                    <Link href="/console/" className="transition hover:text-white">
                      {item}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-12 flex flex-col gap-4 border-t border-[var(--home-line)] pt-6 text-[12px] text-[#7d7396] md:flex-row md:items-center md:justify-between">
          <p>© 2024 屾哥AIGC漫剧带货. All rights reserved.</p>
          <div className="flex gap-5">
            <span>隐私政策</span>
            <span>服务条款</span>
            <span>Cookie 设置</span>
          </div>
        </div>
      </div>
    </footer>
  );
}

const toolFooterColumns = [
  {
    title: "创作与生产",
    items: [
      { label: "场景方案", href: "/console/scenarios" },
      { label: "商品工作台", href: "/console/products" },
      { label: "漫剧视频带货", href: "/console/comic" },
      { label: "爆款视频复刻", href: "/console/tools/viral_video" },
      { label: "自由画布", href: "/projects" },
    ],
  },
  {
    title: "图片与视频",
    items: [
      { label: "AI 图文带货", href: "/console/tools/ecom_gallery" },
      { label: "生成图片", href: "/console/tools/generate_image" },
      { label: "生成视频", href: "/console/tools/generate_video" },
      { label: "AI 一键换装", href: "/console/tools/image_swap" },
      { label: "AI 物品替换", href: "/console/tools/item_replace" },
    ],
  },
  {
    title: "反推与文案",
    items: [
      { label: "视频文案提取", href: "/video-copy" },
      { label: "图片提示词反推", href: "/console/tools/image_prompt" },
      { label: "视频提示词反推", href: "/console/tools/video_prompt" },
      { label: "文案改写", href: "/console/tools/rewrite" },
      { label: "AI 种草文章", href: "/console/tools/seeding_article" },
    ],
  },
];

const toolFooterQuickLinks = [
  { label: "内容广场", href: "/" },
  { label: "创作记录", href: "/console/records" },
  { label: "帮助中心", href: "/help" },
  { label: "客户端下载", href: "/download" },
];

export function ToolFooter() {
  return (
    <footer className="bg-[#151b2e] text-white">
      <div className="mx-auto max-w-[1200px] px-6 py-14">
        <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-[1.5fr_1fr_1fr_0.8fr]">
          <div>
            <div className="flex items-center gap-2.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/sites/manju/logo.png" alt="Logo" className="h-10 w-10 rounded-full object-cover" />
              <strong className="text-[17px] font-bold">屾哥漫剧带货</strong>
            </div>
            <p className="mt-4 max-w-[320px] text-[13px] leading-6 text-[#aab3c8]">
              覆盖场景方案、电商生产、漫剧与视频、图片创作、反推与文案的一站式 AI 创作平台。
            </p>
            <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-[12px] text-[#aab3c8]">
              {toolFooterQuickLinks.map((item) => (
                <Link key={item.href} href={item.href} className="transition hover:text-white">
                  {item.label}
                </Link>
              ))}
            </div>
          </div>

          {toolFooterColumns.map((col) => (
            <div key={col.title}>
              <h3 className="text-[14px] font-semibold text-white">{col.title}</h3>
              <ul className="mt-4 space-y-2.5 text-[13px] text-[#aab3c8]">
                {col.items.map((item) => (
                  <li key={item.label}>
                    <Link href={item.href} className="transition hover:text-white">
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-12 flex flex-col gap-3 border-t border-white/10 pt-6 text-[12px] text-[#8993aa] md:flex-row md:items-center md:justify-between">
          <p>© 2024 屾哥AIGC漫剧带货. All rights reserved.</p>
          <div className="flex gap-5">
            <span>隐私政策</span>
            <span>服务条款</span>
            <span>技术支持</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
