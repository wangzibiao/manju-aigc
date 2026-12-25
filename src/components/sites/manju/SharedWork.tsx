"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { AccountMenu } from "@/components/sites/manju/AccountMenu";
import { BrandLogo } from "@/components/sites/manju/BrandLogo";
import { ToolFooter } from "@/components/sites/manju/Footers";
import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { assetUrl } from "@/lib/api";
import { getPublicShare, type PublicShare } from "@/lib/api/shares";
import { cn } from "@/lib/utils";

import { useAuth } from "./providers";

function formatShareTime(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("zh-CN", { hour12: false });
}

function ShareBody({ token }: { token: string }) {
  const router = useRouter();
  const { user, openLogin } = useAuth();
  const { toast } = useToast();
  const [data, setData] = useState<PublicShare | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [active, setActive] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void getPublicShare(token)
      .then((share) => {
        if (cancelled) return;
        setData(share);
        setError("");
      })
      .catch((fetchError) => {
        if (!cancelled) setError(fetchError instanceof Error ? fetchError.message : "分享加载失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const assets = (data?.assets ?? []).map((item) => ({ ...item, url: assetUrl(item.url) }));
  const current = assets[Math.min(active, Math.max(assets.length - 1, 0))];
  const isVideo = data?.type === "video" || current?.type === "video";
  const isPublic = data?.status === "public" || data?.status === "approved";

  async function copyPrompt() {
    if (!data?.prompt) return;
    try {
      await navigator.clipboard.writeText(data.prompt);
      toast({ tone: "success", title: "提示词已复制" });
    } catch {
      toast({ tone: "error", title: "复制失败", description: "浏览器未授权剪贴板，请手动选择复制。" });
    }
  }

  function startCreating() {
    if (user) {
      router.push("/console");
      return;
    }
    openLogin("register");
  }

  if (loading) {
    return (
      <div className="mx-auto w-full max-w-[980px] px-4 py-8 sm:px-6">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="mt-4 h-[320px] w-full" />
        <Skeleton className="mt-4 h-20 w-full" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto w-full max-w-[560px] px-4 py-16">
        <Empty
          title="分享不存在或已失效"
          description={error || "该分享可能已被作者删除，或链接不正确。"}
          action={
            <Link
              href="/console"
              className="inline-flex h-9 items-center rounded-lg bg-brand px-4 text-[13px] font-medium text-white"
            >
              返回首页
            </Link>
          }
        />
      </div>
    );
  }

  if (!isPublic) {
    return (
      <div className="mx-auto w-full max-w-[560px] px-4 py-16">
        <Empty
          title="作品审核中"
          description="该作品尚未公开，审核通过后即可访问。"
          action={
            <Link
              href="/console"
              className="inline-flex h-9 items-center rounded-lg border border-hairline px-4 text-[13px] text-ink-muted"
            >
              返回首页
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[980px] px-4 py-6 sm:px-6 sm:py-8">
      <div className="mb-4 flex items-center justify-between gap-3">
        <Link href="/console" className="text-[12px] text-ink-muted transition hover:text-brand-strong">
          ← 返回首页
        </Link>
        <span className="rounded-full bg-surface-muted px-2.5 py-1 text-[11px] text-ink-muted">
          浏览 {data.viewCount ?? 0}
        </span>
      </div>

      <section className="overflow-hidden rounded-[18px] border border-hairline bg-surface shadow-card">
        <div className="grid gap-0 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div className="bg-[#0b1220]">
            <div className="flex min-h-[260px] items-center justify-center sm:min-h-[380px]">
              {current ? (
                isVideo ? (
                  <video
                    key={current.url}
                    src={current.url}
                    poster={data.coverUrl ? assetUrl(data.coverUrl) : undefined}
                    controls
                    playsInline
                    className="max-h-[520px] w-full object-contain"
                  />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={current.url} alt={data.title || "作品"} className="max-h-[520px] w-full object-contain" />
                )
              ) : (
                <p className="px-6 py-16 text-[12px] text-white/60">暂无可展示的素材</p>
              )}
            </div>
            {assets.length > 1 ? (
              <div className="flex gap-2 overflow-x-auto border-t border-white/10 px-3 py-2.5">
                {assets.map((item, index) => (
                  <button
                    key={`${item.url}-${index}`}
                    type="button"
                    onClick={() => setActive(index)}
                    className={cn(
                      "h-12 w-12 shrink-0 overflow-hidden rounded-[6px] border-2 transition",
                      index === active ? "border-brand" : "border-transparent opacity-70",
                    )}
                  >
                    {item.type === "video" ? (
                      <span className="grid h-full w-full place-items-center bg-white/10 text-[10px] text-white/80">视频</span>
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={item.url} alt="" className="h-full w-full object-cover" />
                    )}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div className="flex flex-col gap-4 p-5 sm:p-6">
            <div>
              <h1 className="text-[20px] font-semibold leading-7 text-ink-strong">{data.title || "AI 生成作品"}</h1>
              <p className="mt-2 text-[12px] text-ink-muted">
                {data.author ? `${data.author} · ` : ""}
                {formatShareTime(data.createTime)}
              </p>
            </div>

            {data.description ? (
              <p className="text-[13px] leading-6 text-ink">{data.description}</p>
            ) : (
              <p className="text-[13px] leading-6 text-ink-muted">作者暂未填写作品描述。</p>
            )}

            {data.prompt ? (
              <div className="rounded-[10px] border border-hairline bg-surface-muted p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] text-ink-dim">创作提示词</p>
                  <button type="button" onClick={() => void copyPrompt()} className="text-[11px] text-brand-strong">
                    复制
                  </button>
                </div>
                <p className="mt-1.5 line-clamp-4 whitespace-pre-wrap text-[12px] leading-5 text-ink-muted">{data.prompt}</p>
              </div>
            ) : null}

            <div className="mt-auto space-y-2">
              <Button type="button" variant="brand" size="lg" className="w-full" onClick={startCreating}>
                用同款提示词创作
              </Button>
              <p className="text-center text-[11px] text-ink-dim">屾哥漫剧带货 · AI 内容生产与变现平台</p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

export function SharedWork({ token }: { token: string }) {
  return (
    <div className="flex min-h-screen flex-col bg-[var(--tool-bg)] text-ink">
      <header className="border-b border-hairline bg-surface">
        <div className="mx-auto flex h-16 w-full max-w-[980px] items-center justify-between gap-3 px-4 sm:px-6">
          <BrandLogo tone="light" />
          <AccountMenu tone="light" />
        </div>
      </header>
      <main className="flex-1">
        <ShareBody token={token} />
      </main>
      <ToolFooter />
    </div>
  );
}
