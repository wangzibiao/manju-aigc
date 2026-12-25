import type { Metadata } from "next";

import { ToolLanding } from "@/components/sites/manju/ToolLanding";

export const metadata: Metadata = {
  title: "视频文案提取工具 - 支持抖音、小红书、快手等多平台",
  description: "粘贴抖音、小红书、快手、视频号、B站、微博、TikTok、YouTube 等平台视频链接，或上传视频文件，提取口播文案并整理标题、镜头节奏和卖点。",
};

export default async function VideoCopyPage({
  searchParams,
}: {
  searchParams: Promise<{ platform?: string }>;
}) {
  const params = await searchParams;
  return <ToolLanding initialPlatform={params.platform} />;
}
