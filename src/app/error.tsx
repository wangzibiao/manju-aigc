"use client";

import Link from "next/link";
import { useEffect } from "react";

import { Button, buttonVariants } from "@/components/ui/button";

export default function RouteError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="grid min-h-[70vh] place-items-center bg-surface-muted px-5 py-16">
      <section
        role="alert"
        className="w-full max-w-[440px] rounded-[16px] border border-hairline bg-surface p-8 text-center shadow-card"
      >
        <span
          aria-hidden="true"
          className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-danger-soft text-[20px] font-semibold text-danger"
        >
          !
        </span>
        <h1 className="mt-5 text-[20px] font-semibold text-ink-strong">页面加载失败</h1>
        <p className="mt-2 text-[13px] leading-6 text-ink-muted">
          刚才的操作没有完成，可以重试；如果持续失败，请稍后再试或联系在线客服。
        </p>
        {error.digest ? (
          <p className="mt-3 text-[11px] text-ink-dim">错误编号：{error.digest}</p>
        ) : null}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Button type="button" variant="brand" size="md" onClick={() => retry()}>
            重试
          </Button>
          <Link href="/console" className={buttonVariants({ variant: "outline", size: "md" })}>
            返回首页
          </Link>
        </div>
      </section>
    </main>
  );
}
