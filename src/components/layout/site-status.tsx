"use client";

import { useState } from "react";

import { useSite } from "@/components/sites/manju/providers";
import { Button } from "@/components/ui/button";

/** 站点配置拉取失败时的全局提示，避免静默回退到默认内容 */
export function SiteStatusNotice() {
  const { configError, reloadConfig } = useSite();
  const [retrying, setRetrying] = useState(false);

  async function handleRetry() {
    setRetrying(true);
    try {
      await reloadConfig();
    } finally {
      setRetrying(false);
    }
  }

  if (!configError) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-[90] w-[300px] rounded-[12px] border border-warning/30 bg-warning-soft px-4 py-3 text-[12px] shadow-pop"
    >
      <p className="font-medium text-ink-strong">站点配置加载失败</p>
      <p className="mt-1 leading-5 text-ink-muted">
        当前展示默认内容，品牌名与客服信息可能不是最新。
      </p>
      <div className="mt-2">
        <Button type="button" variant="outline" size="sm" onClick={() => void handleRetry()} disabled={retrying}>
          {retrying ? "重试中…" : "重新加载"}
        </Button>
      </div>
    </div>
  );
}
