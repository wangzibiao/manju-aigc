import type { Metadata } from "next";

import { HelpCenter } from "@/components/sites/manju/HelpCenter";

export const metadata: Metadata = {
  title: "帮助中心 · 屾哥漫剧带货",
  description: "快速上手流程、各工具操作步骤与常见问题，帮助你完成第一次创作。",
};

export default function Page() {
  return <HelpCenter />;
}
