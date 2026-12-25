"use client";

import { useState } from "react";

import { errorMessage, formatLocaleTime } from "@/lib/api/client";
import {
  adminAssignTicket,
  adminReplyTicket,
  adminTicketDetail,
  adminTickets,
  adminUpdateTicketStatus,
  getCachedAdmin,
  type AdminTicket,
  type AdminTicketMessage,
} from "@/lib/api/admin";
import { normalizeAdminRole, permissionsForRole } from "@/lib/permissions";
import {
  AdminBadge,
  AdminButton,
  AdminEmpty,
  AdminField,
  AdminModal,
  AdminPanel,
  AdminPagination,
  AdminTable,
  Td,
  Th,
  inputClass,
  textareaClass,
  useAdminLoad,
  useAdminToast,
} from "../ui";

const STATUS_LABELS: Record<string, string> = {
  open: "待处理",
  pending: "处理中",
  resolved: "已解决",
  closed: "已关闭",
};

const STATUS_TONES: Record<string, "orange" | "blue" | "green" | "gray"> = {
  open: "orange",
  pending: "blue",
  resolved: "green",
  closed: "gray",
};

const CATEGORY_LABELS: Record<string, string> = {
  account: "账号问题",
  points: "点数问题",
  payment: "支付问题",
  generation: "生成问题",
  agent: "代理问题",
  other: "其他",
};

function duration(seconds: number): string {
  if (!seconds) return "-";
  if (seconds < 60) return `${seconds} 秒`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} 分钟`;
  return `${(seconds / 3600).toFixed(1)} 小时`;
}

export function TicketsSection() {
  const notify = useAdminToast();
  const canManage = permissionsForRole(normalizeAdminRole(getCachedAdmin()?.role)).includes("tickets:manage");
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const [keyword, setKeyword] = useState("");
  const [search, setSearch] = useState("");
  const [mine, setMine] = useState(false);
  const [overdue, setOverdue] = useState(false);
  const { data, loading, error, reload } = useAdminLoad(
    () => adminTickets({ page, limit: 20, status, keyword: search, mine: mine ? 1 : 0, overdue: overdue ? 1 : 0 }),
    [page, status, search, mine, overdue],
  );

  const [detail, setDetail] = useState<AdminTicket | null>(null);
  const [messages, setMessages] = useState<AdminTicketMessage[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [reply, setReply] = useState("");
  const [actionLoading, setActionLoading] = useState(false);

  const list = data?.items ?? [];
  const stats = data?.stats;
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 20)));

  async function openDetail(ticket: AdminTicket) {
    setDetail(ticket);
    setMessages([]);
    setReply("");
    setDetailLoading(true);
    try {
      const result = await adminTicketDetail(ticket.id);
      setDetail(result.ticket);
      setMessages(result.messages);
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setDetailLoading(false);
    }
  }

  async function refreshDetail(ticketId: number) {
    const result = await adminTicketDetail(ticketId);
    setDetail(result.ticket);
    setMessages(result.messages);
  }

  async function handleReply() {
    if (!detail || !reply.trim()) {
      notify("请填写回复内容", "error");
      return;
    }
    setActionLoading(true);
    try {
      await adminReplyTicket(detail.id, reply.trim());
      setReply("");
      await refreshDetail(detail.id);
      notify("已回复并通知用户", "success");
      reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setActionLoading(false);
    }
  }

  async function handleAssign() {
    if (!detail) return;
    setActionLoading(true);
    try {
      await adminAssignTicket(detail.id);
      await refreshDetail(detail.id);
      notify("已分配给当前账号", "success");
      reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setActionLoading(false);
    }
  }

  async function handleStatus(next: "resolved" | "closed") {
    if (!detail) return;
    setActionLoading(true);
    try {
      await adminUpdateTicketStatus(detail.id, next);
      await refreshDetail(detail.id);
      notify(next === "resolved" ? "工单已标记解决" : "工单已关闭", "success");
      reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setActionLoading(false);
    }
  }

  return (
    <>
      <AdminPanel
        title="客服工单"
        description="用户提交的问题工单；代理与运营可查看，客服可回复、分配与关闭。首次响应超过 24 小时标记超时。"
        actions={<AdminButton variant="ghost" onClick={reload}>刷新</AdminButton>}
        bodyClassName="p-0"
      >
        <div className="grid gap-3 border-b border-[#eef1f6] px-5 py-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl bg-[#fbfdff] px-4 py-3">
            <p className="text-[12px] text-[#667085]">待处理</p>
            <strong className="mt-1 block text-[20px] text-[#0f172a]">{stats?.open ?? 0}</strong>
          </div>
          <div className="rounded-xl bg-[#fbfdff] px-4 py-3">
            <p className="text-[12px] text-[#667085]">处理中</p>
            <strong className="mt-1 block text-[20px] text-[#0f172a]">{stats?.pending ?? 0}</strong>
          </div>
          <div className="rounded-xl bg-[#fff7ed] px-4 py-3">
            <p className="text-[12px] text-[#b45309]">超时未响应</p>
            <strong className="mt-1 block text-[20px] text-[#b45309]">{stats?.overdue ?? 0}</strong>
          </div>
          <div className="rounded-xl bg-[#fbfdff] px-4 py-3">
            <p className="text-[12px] text-[#667085]">平均首次响应</p>
            <strong className="mt-1 block text-[20px] text-[#0f172a]">
              {duration(stats?.avgFirstResponseSeconds ?? 0)}
            </strong>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-[#eef1f6] px-5 py-3">
          <select
            className={`${inputClass} w-[140px]`}
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value="">全部状态</option>
            <option value="open">待处理</option>
            <option value="pending">处理中</option>
            <option value="resolved">已解决</option>
            <option value="closed">已关闭</option>
          </select>
          <input
            className={`${inputClass} w-[220px]`}
            placeholder="标题 / 用户名 / 用户 ID"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                setSearch(keyword.trim());
                setPage(1);
              }
            }}
          />
          <AdminButton onClick={() => { setSearch(keyword.trim()); setPage(1); }}>查询</AdminButton>
          <AdminButton
            variant={mine ? "primary" : "ghost"}
            onClick={() => { setMine((current) => !current); setPage(1); }}
          >
            只看我的
          </AdminButton>
          <AdminButton
            variant={overdue ? "primary" : "ghost"}
            onClick={() => { setOverdue((current) => !current); setPage(1); }}
          >
            只看超时
          </AdminButton>
        </div>

        {error ? <p className="px-5 py-4 text-[13px] text-[#b42318]">{error}</p> : null}
        {loading ? (
          <div className="grid min-h-[160px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
        ) : list.length > 0 ? (
          <div className="px-5 pb-2 pt-1">
            <AdminTable minWidth={980}>
              <thead>
                <tr>
                  <Th>工单</Th>
                  <Th>用户</Th>
                  <Th>分类</Th>
                  <Th>状态</Th>
                  <Th>负责人</Th>
                  <Th>首次响应</Th>
                  <Th>创建时间</Th>
                  <Th>操作</Th>
                </tr>
              </thead>
              <tbody>
                {list.map((ticket) => (
                  <tr key={ticket.id} className="transition hover:bg-[#fafcff]">
                    <Td>
                      <strong className="block max-w-[260px] truncate text-[13px] font-medium">
                        #{ticket.id} {ticket.subject}
                      </strong>
                      <small className="block max-w-[260px] truncate text-[12px] text-[#7b8698]">
                        {ticket.content}
                      </small>
                    </Td>
                    <Td className="text-[12px] text-[#667085]">
                      <span className="block">{ticket.username || `用户 ${ticket.userId}`}</span>
                      <small className="block">ID {ticket.userId}</small>
                    </Td>
                    <Td className="text-[12px] text-[#667085]">
                      <span className="block">{CATEGORY_LABELS[ticket.category] ?? ticket.category}</span>
                      {ticket.priority === "high" ? (
                        <small className="block text-[#b42318]">高优先级</small>
                      ) : null}
                    </Td>
                    <Td>
                      <div className="flex flex-wrap gap-1">
                        <AdminBadge tone={STATUS_TONES[ticket.status] ?? "gray"}>
                          {STATUS_LABELS[ticket.status] ?? ticket.status}
                        </AdminBadge>
                        {ticket.overdue ? <AdminBadge tone="red">超时</AdminBadge> : null}
                      </div>
                    </Td>
                    <Td className="text-[12px] text-[#667085]">{ticket.assignedName || "未分配"}</Td>
                    <Td className="text-[12px] text-[#667085]">
                      {ticket.firstResponseTime ? duration(ticket.firstResponseSeconds) : "-"}
                    </Td>
                    <Td className="whitespace-nowrap text-[12px] text-[#667085]">
                      {formatLocaleTime(ticket.createTime)}
                    </Td>
                    <Td>
                      <AdminButton size="sm" onClick={() => void openDetail(ticket)}>
                        {canManage ? "处理" : "查看"}
                      </AdminButton>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </AdminTable>
            <AdminPagination page={data?.page ?? page} totalPages={totalPages} onChange={setPage} />
          </div>
        ) : (
          <div className="p-5"><AdminEmpty>暂无工单。</AdminEmpty></div>
        )}
      </AdminPanel>

      <AdminModal
        open={Boolean(detail)}
        eyebrow="TICKET DETAIL"
        title={detail ? `#${detail.id} ${detail.subject}` : ""}
        description={
          detail
            ? `提交人：${detail.username || detail.userId} · 分类：${CATEGORY_LABELS[detail.category] ?? detail.category} · 状态：${
                STATUS_LABELS[detail.status] ?? detail.status
              }`
            : undefined
        }
        onClose={() => setDetail(null)}
        width="760px"
        footer={<AdminButton variant="ghost" onClick={() => setDetail(null)}>关闭</AdminButton>}
      >
        {detail ? (
          <div className="grid gap-4">
            {detailLoading ? (
              <p className="text-[12px] text-[#7b8698]">加载中...</p>
            ) : (
              <div className="grid max-h-[320px] gap-3 overflow-y-auto pr-1">
                {messages.map((message) => (
                  <div
                    key={message.id}
                    className={`rounded-xl px-4 py-3 ${
                      message.senderType === "admin" ? "bg-[#f0f7ff]" : "bg-[#f8fafc]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3 text-[12px]">
                      <strong className="font-medium text-[#0f172a]">
                        {message.senderType === "admin" ? `客服 · ${message.senderName}` : message.senderName}
                      </strong>
                      <span className="text-[#98a2b3]">{formatLocaleTime(message.createTime)}</span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-[13px] leading-6 text-[#475467]">
                      {message.content}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {canManage ? (
              <>
                <AdminField label="回复用户" hint="回复后会通过站内通知提醒用户。">
                  <textarea
                    className={textareaClass}
                    rows={3}
                    value={reply}
                    onChange={(event) => setReply(event.target.value)}
                    placeholder="填写处理结果或需要用户补充的信息"
                    disabled={detail.status === "closed"}
                  />
                </AdminField>
                <div className="flex flex-wrap justify-end gap-2">
                  <AdminButton variant="ghost" onClick={() => void handleAssign()} disabled={actionLoading}>
                    分配给我
                  </AdminButton>
                  <AdminButton
                    variant="ghost"
                    onClick={() => void handleStatus("resolved")}
                    disabled={actionLoading || detail.status === "closed"}
                  >
                    标记解决
                  </AdminButton>
                  <AdminButton
                    variant="danger"
                    onClick={() => void handleStatus("closed")}
                    disabled={actionLoading || detail.status === "closed"}
                  >
                    关闭工单
                  </AdminButton>
                  <AdminButton
                    onClick={() => void handleReply()}
                    disabled={actionLoading || detail.status === "closed"}
                  >
                    {actionLoading ? "提交中..." : "发送回复"}
                  </AdminButton>
                </div>
              </>
            ) : (
              <p className="text-[12px] text-[#7b8698]">当前角色仅可查看工单，回复与关闭需要客服权限。</p>
            )}
          </div>
        ) : null}
      </AdminModal>
    </>
  );
}
