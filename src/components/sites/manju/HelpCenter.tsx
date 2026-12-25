"use client";

import Link from "next/link";
import { useState } from "react";

import { AppShell } from "@/components/layout/app-shell";
import { cn } from "@/lib/utils";

import { ToolFooter } from "./Footers";
import { ToolHeader } from "./ToolHeader";

type TabKey = "start" | "tools" | "faq";

const TABS: { key: TabKey; label: string }[] = [
  { key: "start", label: "快速上手" },
  { key: "tools", label: "工具说明" },
  { key: "faq", label: "常见问题" },
];

const basics = [
  {
    title: "注册并登录",
    desc: "首页右上角登录或注册，登录后即可进入左侧工作台。所有生成记录都绑定当前账号。",
  },
  {
    title: "充值点数",
    desc: "顶部「积分充值」选择套餐，支付后点数实时到账。每次提交任务按页面标注的点数扣减。",
  },
  {
    title: "选择工具",
    desc: "左侧按「开始 / 创作中心 / 电商生产 / 漫剧与视频 / 图片创作 / 反推与文案 / 我的」分组，点击工具名称进入工作台。",
  },
  {
    title: "提交与查看结果",
    desc: "填写内容或上传素材后提交，任务在后台排队处理。解析记录与生成记录已合并到「创作记录」，可随时回看、下载。",
  },
];

const tutorials = [
  {
    group: "创作中心",
    items: [
      {
        name: "场景方案",
        href: "/console/scenarios",
        steps: ["选择现成标准方案，或用 AI 场景助理描述需求自动匹配", "填写参数并一键生成；结果不满意可转为可编辑画布精调", "需要完全自定义流程时，再进入自由画布用节点自由编排"],
      },
      {
        name: "自由画布",
        href: "/projects",
        steps: ["适合进阶用户：新建自由画布或从官方模板复制，进入独立无限画布", "从左侧节点库添加输入、工具、文本、图片、视频与输出节点", "拖拽端口连线后运行，预览或下载结果，并可导出为 JSON"],
      },
    ],
  },
  {
    group: "电商生产",
    items: [
      {
        name: "商品工作台",
        href: "/console/products",
        steps: ["新建商品并录入商品基础信息、卖点与素材", "在主图套装、详情页、图文包、人物换装或物品替换面板按需生成方案与候选图", "在成品中查看质检状态并导出交付，或用批量生产一次处理多个商品"],
      },
      {
        name: "AI 图文带货",
        href: "/console/tools/ecom_gallery",
        steps: ["上传商品图并填写商品名、卖点与需求", "「Skill 方案出图」选择电商平台与产出范围并逐张核对提示词；「快速单图」按平台直接生成单张带货图与文案", "生成结果可在右侧预览、下载，并同步到创作记录"],
      },
    ],
  },
  {
    group: "漫剧与视频",
    items: [
      {
        name: "漫剧视频带货",
        href: "/console/comic",
        steps: ["选择漫剧分类或从资产中心挑选素材", "填写剧情与卖点，生成分镜", "导出脚本后进入视频生成"],
      },
      {
        name: "爆款视频复刻",
        href: "/console/tools/viral_video",
        steps: ["上传爆款视频或粘贴链接", "反推提示词后可用 AI 再优化", "上传参考图并选择视频服务商生成"],
      },
      {
        name: "生成视频",
        href: "/console/tools/generate_video",
        steps: ["填写视频提示词，描述画面、人物与镜头节奏", "参考图可选，上传后用于图生视频", "选择比例、时长、清晰度与服务商，提交后等待成片"],
      },
    ],
  },
  {
    group: "图片创作",
    items: [
      {
        name: "生成图片",
        href: "/console/tools/generate_image",
        steps: ["填写生成描述：主体、风格、构图与光影", "参考图可选，上传后按参考图复刻同款风格", "选择比例与清晰度，提交后等待生成并下载原图"],
      },
      {
        name: "AI 一键换装",
        href: "/console/tools/image_swap",
        steps: ["上传衣物图和真人参考图", "选择姿势裂变与拍摄角度", "补充要求后生成，参考图人物身份保持不变"],
      },
      {
        name: "AI 物品替换",
        href: "/console/tools/item_replace",
        steps: ["上传物品图和包含同类物品的参考图", "系统识别两张图后只替换同类物品", "检查场景、光线与构图是否保持一致"],
      },
    ],
  },
  {
    group: "反推与文案",
    items: [
      {
        name: "视频文案提取",
        href: "/console/tools/video_script_reverse",
        steps: ["选择视频平台，粘贴视频链接、上传视频或输入文案", "选择通用剧本、口播复刻等模式", "获取口播文案与分场脚本"],
      },
      {
        name: "图片提示词反推",
        href: "/console/tools/image_prompt",
        steps: ["上传图片或粘贴图片链接", "系统解析主题、构图、风格与光线", "复制相似图片提示词到生成工具"],
      },
      {
        name: "视频提示词反推",
        href: "/console/tools/video_prompt",
        steps: ["上传视频或输入镜头描述", "拆解镜头语言、节奏与画风", "按镜头顺序获得分镜提示词"],
      },
      {
        name: "文案改写",
        href: "/console/tools/rewrite",
        steps: ["粘贴需要改写的原文案，或点击示例快速填入", "提交后按结构优化、卖点强化与表达润色生成改写结果", "复制改写文案继续用于脚本或种草文章创作"],
      },
      {
        name: "AI 种草文章",
        href: "/console/tools/seeding_article",
        steps: ["输入产品信息或上传产品图", "选择是否带图解析", "生成带标题、正文与话题标签的种草文章"],
      },
    ],
  },
  {
    group: "我的",
    items: [
      {
        name: "资产中心",
        href: "/console/assets",
        steps: ["集中管理已上传的图片、视频与音频", "查看素材被哪些任务引用", "复制公网地址用于其他工具"],
      },
      {
        name: "创作记录",
        href: "/console/records",
        steps: ["进入「创作记录」，在解析记录与生成记录两个 Tab 间切换", "按类型、状态或关键词筛选历史任务", "查看详情、下载结果素材，或重新提交任务"],
      },
    ],
  },
];

const faqs = [
  {
    q: "场景方案和自由画布有什么区别？",
    a: "场景方案是后台预置的标准流程，选方案、填参数即可一键生成，适合大多数日常需求；自由画布面向进阶用户，可在无限画布自由添加和连接节点，适合需要完全自定义的流程。场景方案生成后也可转为可编辑画布继续精调。",
  },
  {
    q: "为什么生成任务一直显示处理中？",
    a: "图片通常需要 20-90 秒，视频需要 1-5 分钟。若长时间未完成，可到「创作记录」的生成记录中查看任务状态；仍无结果时请联系客服检查后台接口配置。",
  },
  {
    q: "上传的文件有限制吗？",
    a: "支持图片、视频和音频，单个文件最大 100MB。上传后会转为公网临时地址，7 天后自动删除，请及时下载结果。",
  },
  {
    q: "换装和物品替换会改变人物或场景吗？",
    a: "提示词会尽量保持人物身份、场景与构图不变，只替换目标服饰或同类物品。生成后如出现偏差，可在补充要求中写明需要保留的细节后重试。",
  },
  {
    q: "后台没有配置 AI 接口会怎样？",
    a: "未配置时任务会进入本地占位模式，返回占位结果或提示接入模型。请让管理员在后台「接口配置」中启用对应场景。",
  },
  {
    q: "点数是如何扣除的？充值未到账怎么办？",
    a: "每个任务提交时按页面标注的点数扣减，可在「创作记录」中查看消耗明细。若支付后点数未到账，请提交工单并附上订单信息，客服会尽快核对。",
  },
  {
    q: "前台和后台地址分别是什么？",
    a: "前台访问域名根目录，运营后台访问 /admin/。后台账号由管理员分配，前台账号与后台账号相互独立。",
  },
];

function StartPanel({ onOpenTools }: { onOpenTools: () => void }) {
  return (
    <div>
      <h2 className="text-[18px] font-semibold text-[#151b2e]">四步开始使用</h2>
      <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {basics.map((item, index) => (
          <div key={item.title} className="rounded-[16px] border border-[#e9edf3] bg-white p-5">
            <span className="grid h-8 w-8 place-items-center rounded-full bg-brand-soft text-[13px] font-semibold text-brand-strong">
              {index + 1}
            </span>
            <p className="mt-3 text-[15px] font-semibold text-[#151b2e]">{item.title}</p>
            <p className="mt-2 text-[12px] leading-6 text-[#5b6475]">{item.desc}</p>
          </div>
        ))}
      </div>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-brand/25 bg-brand-soft/60 px-5 py-4">
        <p className="text-[13px] text-[#5b6475]">
          已经了解基本流程？可以按工具查看具体操作步骤，或直接进入工作台开始创作。
        </p>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            onClick={onOpenTools}
            className="inline-flex h-9 items-center rounded-[9px] border border-brand/30 bg-white px-4 text-[12px] font-medium text-brand-strong transition hover:border-brand"
          >
            查看工具说明
          </button>
          <Link
            href="/console"
            className="inline-flex h-9 items-center rounded-[9px] bg-brand px-4 text-[12px] font-medium text-white transition hover:bg-brand-strong"
          >
            进入工作台
          </Link>
        </div>
      </div>
    </div>
  );
}

function ToolsPanel() {
  return (
    <div>
      <h2 className="text-[18px] font-semibold text-[#151b2e]">各工具操作方法</h2>
      <p className="mt-1 text-[13px] text-[#5b6475]">按左侧工作台分组整理，点击「去使用」可直接进入对应工具。</p>
      <div className="mt-5 space-y-8">
        {tutorials.map((group) => (
          <div key={group.group}>
            <p className="text-[12px] font-semibold uppercase tracking-[0.2em] text-[#98a2b3]">{group.group}</p>
            <div className="mt-3 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {group.items.map((item) => (
                <div key={item.name} className="rounded-[16px] border border-[#e9edf3] bg-white p-5">
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-[15px] font-semibold text-[#151b2e]">{item.name}</p>
                    <Link href={item.href} className="shrink-0 text-[12px] text-brand-strong transition hover:text-brand">
                      去使用 ›
                    </Link>
                  </div>
                  <ol className="mt-3 space-y-2">
                    {item.steps.map((step, index) => (
                      <li key={step} className="flex gap-2 text-[12px] leading-6 text-[#5b6475]">
                        <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#f6f8fc] text-[10px] font-medium text-brand-strong">
                          {index + 1}
                        </span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function FaqPanel() {
  return (
    <div>
      <h2 className="text-[18px] font-semibold text-[#151b2e]">常见问题</h2>
      <div className="mt-4 space-y-3">
        {faqs.map((item) => (
          <details key={item.q} className="group rounded-[14px] border border-[#e9edf3] bg-white px-5 py-4">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[14px] font-semibold text-[#151b2e]">
              {item.q}
              <span className="text-[16px] text-[#98a2b3] transition group-open:rotate-45">+</span>
            </summary>
            <p className="mt-3 text-[12px] leading-6 text-[#5b6475]">{item.a}</p>
          </details>
        ))}
      </div>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[#e9edf3] bg-white px-5 py-4">
        <div>
          <p className="text-[14px] font-semibold text-[#151b2e]">还有其他问题？</p>
          <p className="mt-1 text-[12px] text-[#5b6475]">提交工单并说明使用场景，我们会尽快跟进处理。</p>
        </div>
        <Link
          href="/tickets"
          className="inline-flex h-9 shrink-0 items-center rounded-[9px] bg-brand px-4 text-[12px] font-medium text-white transition hover:bg-brand-strong"
        >
          提交工单
        </Link>
      </div>
    </div>
  );
}

export function HelpCenter() {
  const [tab, setTab] = useState<TabKey>("start");

  return (
    <AppShell className="bg-[#f6f8fc]" header={<ToolHeader />} footer={<ToolFooter />}>
      <main className="flex-1 pb-16">
        <section className="border-b border-[#e9edf3] bg-white">
          <div className="mx-auto max-w-[1200px] px-4 pt-10 sm:px-5">
            <p className="text-[12px] font-semibold uppercase tracking-[0.28em] text-brand-strong">帮助中心</p>
            <h1 className="mt-3 text-[30px] font-bold leading-tight text-[#151b2e] sm:text-[36px]">
              从第一次创作到常见问题
            </h1>
            <p className="mt-3 max-w-[760px] text-[14px] leading-7 text-[#5b6475]">
              快速上手流程、各工具操作步骤与常见问题都在这里。按下面的栏目切换，找到你需要的内容。
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link
                href="/console"
                className="rounded-full bg-brand px-5 py-2.5 text-[13px] font-medium text-white transition hover:bg-brand-strong"
              >
                进入工作台
              </Link>
              <Link
                href="/download"
                className="rounded-full border border-[#d9e0ea] bg-white px-5 py-2.5 text-[13px] font-medium text-[#3d4655] transition hover:border-brand/40 hover:text-brand-strong"
              >
                客户端下载
              </Link>
            </div>
            <div
              role="tablist"
              aria-label="帮助中心栏目"
              className="mt-8 flex gap-2 overflow-x-auto pb-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {TABS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.key}
                  onClick={() => setTab(item.key)}
                  className={cn(
                    "shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-[13px] transition",
                    tab === item.key
                      ? "bg-brand font-medium text-white"
                      : "border border-hairline bg-surface text-ink-muted hover:border-brand/40 hover:text-ink-strong",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-[1200px] px-4 py-8 sm:px-5">
          {tab === "start" ? <StartPanel onOpenTools={() => setTab("tools")} /> : null}
          {tab === "tools" ? <ToolsPanel /> : null}
          {tab === "faq" ? <FaqPanel /> : null}
        </section>
      </main>
    </AppShell>
  );
}
