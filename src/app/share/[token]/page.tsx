import type { Metadata } from "next";

import { SharedWork } from "@/components/sites/manju/SharedWork";

export const metadata: Metadata = {
  title: "作品分享 · 屾哥AIGC漫剧带货",
  description: "查看 AI 生成作品与创作提示词，一键用同款提示词创作。",
};

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  return <SharedWork token={token} />;
}
