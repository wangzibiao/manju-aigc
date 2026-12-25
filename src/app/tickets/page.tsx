"use client";

import { useEffect, useState } from "react";

import {
  AccountHeading,
  AccountPanel,
  useAccountLoad,
} from "@/components/sites/account/AccountUI";
import { useAuth } from "@/components/sites/manju/providers";
import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";
import {
  closeMemberTicket,
  createMemberTicket,
  errorMessage,
  formatTime,
  memberTicketDetail,
  memberTickets,
  replyMemberTicket,
  type MemberTicket,
  type MemberTicketMessage,
} from "@/lib/api";

const STATUS_LABELS: Record<string, string> = {
  open: "待处理",
  pending: "处理中",
  resolved: "已解决",
  closed: "已关闭",
};

const CATEGORY_OPTIONS = [
  { value: "account", label: "账号问题" },
  { value: "points", label: "点数问题" },
  { value: "payment", label: "支付问题" },
  { value: "generation", label: "生成问题" },
  { value: "agent", label: "代理问题" },
  { value: "other", label: "其他" },
];

function ticketStatusClass(status: string): string {
  if (status === "open") return "bg-[#fff7ed] text-[#b45309]";
  if (status === "pending") return "bg-[#eff8ff] text-[#175cd3]";
  if (status === "resolved") return "bg-[#ecfdf3] text-[#067647]";
  return "bg-[#f2f4f7] text-[#667085]";
}

export default function TicketsPage() {
  const { user, requireLogin } = useAuth();
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useAccountLoad(
    () => (user ? memberTickets({ page, limit: 20 }) : Promise.resolve(null)),
    [user?.id, page],
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ subject: "", content: "", category: "other" });
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  const [detail, setDetail] = useState<{ ticket: MemberTicket; messages: MemberTicketMessage[] } | null>(null);
  const [reply, setReply] = useState("");
  const [replying, setReplying] = useState(false);
  const [detailBusy, setDetailBusy] = useState(false);

  useEffect(() => {
    setDetail(null);
  }, [user?.id]);

  async function openDetail(ticket: MemberTicket) {
    setDetailBusy(true);
    setReply("");
    try {
      setDetail(await memberTicketDetail(ticket.id));
    } catch (cause) {
      setMessage(errorMessage(cause));
    } finally {
      setDetailBusy(false);
    }
  }

  async function handleCreate() {
    if (!requireLogin()) return;
    if (!form.subject.trim()) {
      setMessage("请填写工单标题");
      return;
    }
    if (form.content.trim().length < 5) {
      setMessage("请描述遇到的问题（至少 5 个字）");
      return;
    }
    setSubmitting(true);
    setMessage("");
    try {
      const ticket = await createMemberTicket({
        subject: form.subject.trim(),
        content: form.content.trim(),
        category: form.category,
      });
      setForm({ subject: "", content: "", category: "other" });
      setCreateOpen(false);
      setMessage("工单已提交，客服会尽快处理。");
      reload();
      await openDetail(ticket);
    } catch (cause) {
      setMessage(errorMessage(cause));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReply() {
    if (!detail || !reply.trim()) {
      setMessage("请填写回复内容");
      return;
    }
    setReplying(true);
    try {
      await replyMemberTicket(detail.ticket.id, reply.trim());
      setReply("");
      setDetail(await memberTicketDetail(detail.ticket.id));
      reload();
    } catch (cause) {
      setMessage(errorMessage(cause));
    } finally {
      setReplying(false);
    }
  }

  async function handleClose() {
    if (!detail) return;
    setReplying(true);
    try {
      await closeMemberTicket(detail.ticket.id);
      setDetail(await memberTicketDetail(detail.ticket.id));
      setMessage("工单已关闭。");
      reload();
    } catch (cause) {
      setMessage(errorMessage(cause));
    } finally {
      setReplying(false);
    }
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div>
      <AccountHeading
        title="客服工单"
        description="提交问题、查看处理进度并与客服沟通。"
        action={
          <Button
            variant="brand"
            size="md"
            onClick={() => {
              if (!requireLogin()) return;
              setCreateOpen((current) => !current);
            }}
          >
            {createOpen ? "收起" : "新建工单"}
          </Button>
        }
      />

      {message ? (
        <div className="mb-4 rounded-[12px] border border-brand/20 bg-brand-soft px-4 py-3 text-[13px] text-brand-strong">
          {message}
        </div>
      ) : null}

      {createOpen ? (
        <div className="mb-4">
          <AccountPanel title="新建工单" description="请尽量提供订单号、任务 ID 或报错截图描述，便于快速定位。">
            <div className="grid gap-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1 text-[12px] text-ink-muted">
                  工单标题
                  <input
                    className="h-10 rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
                    value={form.subject}
                    onChange={(event) => setForm({ ...form, subject: event.target.value })}
                    placeholder="例如：充值成功但点数未到账"
                  />
                </label>
                <label className="grid gap-1 text-[12px] text-ink-muted">
                  问题分类
                  <select
                    className="h-10 rounded-[8px] border border-hairline bg-surface px-3 text-[13px] text-ink-strong outline-none focus:border-brand"
                    value={form.category}
                    onChange={(event) => setForm({ ...form, category: event.target.value })}
                  >
                    {CATEGORY_OPTIONS.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="grid gap-1 text-[12px] text-ink-muted">
                问题描述
                <textarea
                  className="min-h-[120px] rounded-[8px] border border-hairline bg-surface px-3 py-2 text-[13px] text-ink-strong outline-none focus:border-brand"
                  value={form.content}
                  onChange={(event) => setForm({ ...form, content: event.target.value })}
                  placeholder="请描述出现问题的步骤、时间和相关单号"
                />
              </label>
              <div className="flex justify-end">
                <Button variant="brand" size="md" disabled={submitting} onClick={() => void handleCreate()}>
                  {submitting ? "提交中…" : "提交工单"}
                </Button>
              </div>
            </div>
          </AccountPanel>
        </div>
      ) : null}

      {detail ? (
        <div className="mb-4">
          <AccountPanel
            title={`#${detail.ticket.id} ${detail.ticket.subject}`}
            description={`状态：${STATUS_LABELS[detail.ticket.status] ?? detail.ticket.status} · 提交于 ${formatTime(
              detail.ticket.createTime,
            )}`}
            action={
              <Button variant="soft" size="sm" onClick={() => setDetail(null)}>
                收起
              </Button>
            }
          >
            <div className="grid max-h-[360px] gap-3 overflow-y-auto pr-1">
              {detail.messages.map((item) => (
                <div
                  key={item.id}
                  className={`rounded-[12px] px-4 py-3 ${
                    item.senderType === "admin" ? "bg-brand-soft" : "bg-surface-muted"
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] text-ink-dim">
                    <span>{item.senderType === "admin" ? "客服" : "我"}</span>
                    <span>{formatTime(item.createTime)}</span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-[13px] leading-6 text-ink">{item.content}</p>
                </div>
              ))}
            </div>
            {detail.ticket.status !== "closed" ? (
              <div className="mt-4 grid gap-2">
                <textarea
                  className="min-h-[92px] rounded-[8px] border border-hairline bg-surface px-3 py-2 text-[13px] text-ink-strong outline-none focus:border-brand"
                  value={reply}
                  onChange={(event) => setReply(event.target.value)}
                  placeholder="补充说明或回复客服"
                />
                <div className="flex justify-end gap-2">
                  <Button variant="soft" size="sm" disabled={replying} onClick={() => void handleClose()}>
                    关闭工单
                  </Button>
                  <Button variant="brand" size="sm" disabled={replying} onClick={() => void handleReply()}>
                    {replying ? "提交中…" : "发送回复"}
                  </Button>
                </div>
              </div>
            ) : (
              <p className="mt-3 text-[12px] text-ink-dim">该工单已关闭，如需继续咨询请新建工单。</p>
            )}
          </AccountPanel>
        </div>
      ) : null}

      <AccountPanel title="我的工单" description="点击工单查看完整沟通记录。">
        {error ? <p className="text-[12px] text-danger">{error}</p> : null}
        {!user ? (
          <p className="text-[12px] text-ink-muted">登录后提交和查看工单。</p>
        ) : loading ? (
          <p className="text-[12px] text-ink-muted">加载中…</p>
        ) : data && data.items.length > 0 ? (
          <div className="grid gap-3">
            {data.items.map((ticket) => (
              <button
                key={ticket.id}
                type="button"
                onClick={() => void openDetail(ticket)}
                className="flex items-center justify-between gap-3 rounded-[12px] border border-hairline bg-surface px-4 py-3 text-left transition hover:border-brand/40"
              >
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium text-ink-strong">
                    #{ticket.id} {ticket.subject}
                  </p>
                  <p className="mt-1 truncate text-[11px] text-ink-dim">{ticket.content}</p>
                  <p className="mt-1 text-[11px] text-ink-dim">提交于 {formatTime(ticket.createTime)}</p>
                </div>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] ${ticketStatusClass(ticket.status)}`}>
                  {STATUS_LABELS[ticket.status] ?? ticket.status}
                </span>
              </button>
            ))}
            {totalPages > 1 ? (
              <div className="flex justify-end gap-2">
                <Button variant="soft" size="sm" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>
                  上一页
                </Button>
                <span className="self-center text-[12px] text-ink-dim">
                  {page} / {totalPages}
                </span>
                <Button
                  variant="soft"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage((value) => value + 1)}
                >
                  下一页
                </Button>
              </div>
            ) : null}
          </div>
        ) : (
          <Empty
            title="还没有工单"
            description="遇到问题可点击右上角「新建工单」，我们会尽快处理。"
          />
        )}
      </AccountPanel>

      {detailBusy ? <p className="mt-3 text-[12px] text-ink-dim">工单加载中…</p> : null}
    </div>
  );
}
