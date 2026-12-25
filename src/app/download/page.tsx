import type { Metadata } from "next";

import { AppShell } from "@/components/layout/app-shell";
import { DownloadCenter } from "@/components/sites/manju/DownloadCenter";
import { ToolFooter } from "@/components/sites/manju/Footers";
import { ToolHeader } from "@/components/sites/manju/ToolHeader";

export const metadata: Metadata = {
  title: "客户端下载 · 屾哥漫剧带货",
  description: "下载 Windows、macOS、Android、iOS 客户端，与网页端共用账号与点数。",
};

export default function Page() {
  return (
    <AppShell header={<ToolHeader />} footer={<ToolFooter />}>
      <DownloadCenter />
    </AppShell>
  );
}
