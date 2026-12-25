"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { AccountHeading, AccountPanel, useAccountLoad } from "@/components/sites/account/AccountUI";
import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api";
import {
  listNotifications,
  markNotificationsRead,
  type NotificationItem,
} from "@/lib/api/notifications";
import { cn } from "@/lib/utils";

type Filter = "all" | "unread";

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "unread", label: "未读" },
];

const TYPE_META: Record<string, { label: string; glyph: string; className: string }> = {
  task: { label: "任务", glyph: "⚡", className: "bg-brand-soft text-brand-strong" },
  review: { label: "审核", glyph: "✓", className: "bg-warning-soft text-warning" },
  balance: { label: "余额", glyph: "¥", className: "bg-success-soft text-success" },
  activity: { label: "活动", glyph: "★", className: "bg-brand-soft text-brand-strong" },
  system: { label: "系统", glyph: "◉", className: "bg-surface-muted text-ink-muted" },
};

function formatNotifyTime(value: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("zh-CN", { hour12: false });
}

export function NotificationsCenter() {
  const router = useRouter();
  const { toast } = useToast();
  const [filter, setFilter] = useState<Filter>("all");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);

  const { data, loading, error, reload } = useAccountLoad(
    () => listNotifications({ page, pageSize: 20, unreadOnly: filter === "unread" }),
    [filter, page],
  );

  const items = data?.items ?? [];
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 20)));

  async function handleOpen(item: NotificationItem) {
    if (!item.read) {
      try {
        await markNotificationsRead([item.id]);
      } catch {
        // 标记失败不阻塞查看
      }
    }
    if (item.link) {
      router.push(item.link);
      return;
    }
    reload();
  }

  async function handleReadAll() {
    setBusy(true);
    try {
      const result = await markNotificationsRead();
      toast({
        tone: "success",
        title: result.affected ? `已标记 ${result.affected} 条为已读` : "没有未读通知",
      });
      reload();
    } catch (readError) {
      toast({ tone: "error", title: "操作失败", description: errorMessage(readError) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <AccountHeading
        title="通知中心"
        description={
          data
            ? `共 ${data.total} 条通知，${data.unread} 条未读。任务完成与内容审核结果会在这里提醒。`
            : "任务完成与内容审核结果会在这里提醒。"
        }
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="soft" size="md" onClick={reload}>
              刷新
            </Button>
            <Button
              variant="brand"
              size="md"
              disabled={busy || (data?.unread ?? 0) === 0}
              onClick={() => void handleReadAll()}
            >
              全部标为已读
            </Button>
          </div>
        }
      />

      <AccountPanel
        title="消息列表"
        description="点击通知可直接跳转到对应页面，并自动标记为已读。"
        action={
          <div className="flex flex-wrap gap-1 rounded-full bg-surface-muted p-1">
            {FILTERS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  if (item.key === filter) return;
                  setFilter(item.key);
                  setPage(1);
                }}
                aria-pressed={item.key === filter}
                className={cn(
                  "rounded-full px-3.5 py-1.5 text-[12px] transition",
                  item.key === filter
                    ? "bg-surface font-medium text-brand-strong shadow-card"
                    : "text-ink-muted hover:text-ink-strong",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
        }
        bodyClassName="pt-2"
      >
        {loading && items.length === 0 ? (
          <div className="space-y-2 py-2">
            {[0, 1, 2, 3].map((item) => (
              <Skeleton key={item} className="h-16 w-full" />
            ))}
          </div>
        ) : error && items.length === 0 ? (
          <div className="rounded-[12px] border border-dashed border-danger/30 bg-danger-soft/40 px-5 py-6 text-center">
            <p className="text-[13px] text-ink-muted">{error}</p>
            <button
              type="button"
              onClick={reload}
              className="mt-3 rounded-full border border-danger/30 bg-surface px-4 py-1.5 text-[12px] text-danger"
            >
              重试
            </button>
          </div>
        ) : items.length === 0 ? (
          <Empty
            title={filter === "unread" ? "没有未读通知" : "暂无通知"}
            description="生成任务完成、作品审核结果等消息会在这里出现。"
            action={
              filter === "unread" ? (
                <Button variant="soft" size="sm" onClick={() => setFilter("all")}>
                  查看全部通知
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ul className={cn("divide-y divide-hairline", loading && "opacity-60")}>
            {items.map((item) => {
              const meta = TYPE_META[item.type] ?? TYPE_META.system;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => void handleOpen(item)}
                    className="flex w-full items-start gap-3 py-3.5 text-left transition hover:bg-surface-muted/60"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full text-[14px]",
                        meta.className,
                      )}
                    >
                      {meta.glyph}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span
                          className={cn(
                            "truncate text-[13px]",
                            item.read ? "text-ink" : "font-semibold text-ink-strong",
                          )}
                        >
                          {item.title}
                        </span>
                        <span className="shrink-0 rounded-full bg-surface-muted px-2 py-0.5 text-[10px] text-ink-muted">
                          {meta.label}
                        </span>
                        {item.read ? null : (
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand" aria-label="未读" />
                        )}
                      </span>
                      {item.content ? (
                        <span className="mt-1 block truncate text-[12px] leading-5 text-ink-muted">
                          {item.content}
                        </span>
                      ) : null}
                      <span className="mt-1 block text-[11px] text-ink-dim">
                        {formatNotifyTime(item.createTime)}
                      </span>
                    </span>
                    {item.link ? (
                      <span className="mt-1 shrink-0 text-[11px] text-brand-strong">查看 →</span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4 text-[12px] text-ink-muted">
          <span>
            第 {data?.page ?? page} / {totalPages} 页
          </span>
          <div className="flex gap-2">
            <Button
              variant="soft"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
            >
              上一页
            </Button>
            <Button
              variant="soft"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((value) => value + 1)}
            >
              下一页
            </Button>
          </div>
        </div>
      </AccountPanel>
    </div>
  );
}
