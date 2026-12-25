import type { Metadata } from "next";
import "./globals.css";
import { AppProviders } from "@/components/sites/manju/providers";
import { GlobalLoginModal } from "@/components/sites/manju/LoginModal";
import { SiteStatusNotice } from "@/components/layout/site-status";
import { ToastProvider } from "@/components/ui/toast";

export const metadata: Metadata = {
  title: "屾哥AIGC漫剧带货+超级ip智能体",
  description: "一款AI短剧带货平台，集内容解析、提示词生成、视频生成、电商图设计和素材整理于一体",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html:
              '(function(){try{var p=localStorage.getItem("mj_workspace_theme")||"system";var d=p==="dark"||(p==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.dataset.mjTheme=d?"dark":"light";}catch(e){}})();',
          }}
        />
      </head>
      <body className="min-h-full flex flex-col">
        <AppProviders>
          <ToastProvider>
            {children}
            <GlobalLoginModal />
            <SiteStatusNotice />
          </ToastProvider>
        </AppProviders>
      </body>
    </html>
  );
}
