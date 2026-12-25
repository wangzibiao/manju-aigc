export type WorkspaceNavItem = {
  key: string;
  label: string;
  href?: string;
  soon?: boolean;
};

export type WorkspaceNavGroup = {
  key: string;
  label?: string;
  items: WorkspaceNavItem[];
};

export const workspaceGroups: WorkspaceNavGroup[] = [
  {
    key: "start",
    label: "开始",
    items: [
      { key: "home", label: "首页", href: "/console" },
      { key: "content_feed", label: "内容广场", href: "/" },
    ],
  },
  {
    key: "create",
    label: "创作中心",
    items: [
      { key: "scenarios", label: "场景方案", href: "/console/scenarios" },
      { key: "canvas", label: "自由画布", href: "/projects" },
    ],
  },
  {
    key: "commerce",
    label: "电商生产",
    items: [
      { key: "products_workbench", label: "商品工作台", href: "/console/products" },
      { key: "ecom_gallery", label: "AI图文带货", href: "/console/tools/ecom_gallery" },
    ],
  },
  {
    key: "comic_video",
    label: "漫剧与视频",
    items: [
      { key: "comic", label: "漫剧视频带货", href: "/console/comic" },
      { key: "viral_replica", label: "爆款视频复刻", href: "/console/tools/viral_video" },
      { key: "video_create", label: "生成视频", href: "/console/tools/generate_video" },
    ],
  },
  {
    key: "image",
    label: "图片创作",
    items: [
      { key: "image_create", label: "生成图片", href: "/console/tools/generate_image" },
      { key: "image_swap", label: "AI一键换装", href: "/console/tools/image_swap" },
      { key: "item_replace", label: "AI物品替换", href: "/console/tools/item_replace" },
    ],
  },
  {
    key: "reverse_copy",
    label: "反推与文案",
    items: [
      { key: "reverse_video_copy", label: "视频文案提取", href: "/console/tools/video_script_reverse" },
      { key: "reverse_image_prompt", label: "图片提示词反推", href: "/console/tools/image_prompt" },
      { key: "reverse_video_prompt", label: "视频提示词反推", href: "/console/tools/video_prompt" },
      { key: "copy_rewrite", label: "文案改写", href: "/console/tools/rewrite" },
      { key: "seeding_article", label: "AI种草文章", href: "/console/tools/seeding_article" },
    ],
  },
  {
    key: "me",
    label: "我的",
    items: [
      { key: "assets", label: "资产中心", href: "/console/assets" },
      { key: "records", label: "创作记录", href: "/console/records" },
      { key: "account", label: "账户中心", href: "/account" },
      { key: "notifications", label: "通知中心", href: "/notifications" },
      { key: "agent", label: "代理中心", href: "/agent" },
    ],
  },
];

export const topbarLinks: { key: string; label: string; href?: string; soon?: boolean }[] = [
  { key: "service", label: "联系客服" },
  { key: "help", label: "帮助中心", href: "/help" },
  { key: "agent", label: "申请代理", href: "/agent" },
  { key: "feedback", label: "问题反馈", href: "/tickets" },
  { key: "download", label: "客户端下载", href: "/download" },
];

export function isWorkspaceItemActive(pathname: string, item: WorkspaceNavItem): boolean {
  if (!item.href) return false;
  if (item.key === "home") return pathname === "/console" || pathname === "/console/";
  if (item.key === "content_feed") {
    return pathname === "/" || pathname === "/cases" || pathname === "/inspirations";
  }
  if (item.key === "records") return pathname.startsWith("/console/records");
  if (item.key === "account") return pathname === "/account" || pathname.startsWith("/account/");
  if (item.key === "notifications") return pathname.startsWith("/notifications");
  if (item.key === "agent") return pathname.startsWith("/agent");
  return pathname === item.href || pathname.startsWith(`${item.href.replace(/\/$/, "")}/`);
}
