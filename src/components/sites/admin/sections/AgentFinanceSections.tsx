"use client";

import { useState } from "react";

import { errorMessage, formatLocaleTime } from "@/lib/api/client";
import {
  adminCreateSettlement,
  adminMarkSettlementPaid,
  adminReviewWithdrawal,
  adminSettlements,
  adminWithdrawals,
  type AdminSettlement,
  type AdminWithdrawal,
  type AdminWithdrawalPage,
} from "@/lib/api/admin";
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
  confirmAction,
  inputClass,
  textareaClass,
  useAdminLoad,
  useAdminToast,
} from "../ui";

function yuan(value: number | null | undefined): string {
  return (Number(value || 0) / 100).toFixed(2);
}

const SETTLEMENT_STATUS: Record<string, { label: string; tone: "green" | "orange" | "gray" }> = {
  pending: { label: "待打款", tone: "orange" },
  paid: { label: "已打款", tone: "green" },
};

const WITHDRAW_STATUS: Record<string, { label: string; tone: "green" | "orange" | "red" | "gray" }> = {
  pending: { label: "待审核", tone: "orange" },
  approved: { label: "已通过", tone: "green" },
  paid: { label: "已打款", tone: "green" },
  rejected: { label: "已驳回", tone: "red" },
};

function settlementStatus(status: string) {
  return SETTLEMENT_STATUS[status] ?? { label: status || "-", tone: "gray" as const };
}

function withdrawStatus(status: string) {
  return WITHDRAW_STATUS[status] ?? { label: status || "-", tone: "gray" as const };
}

function firstDayOfMonth(): string {
  const now = new Date();
  const date = new Date(now.getFullYear(), now.getMonth(), 1);
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 10);
}

function todayKey(): string {
  const now = new Date();
  const offset = now.getTimezoneOffset();
  return new Date(now.getTime() - offset * 60_000).toISOString().slice(0, 10);
}

export function SettlementsSection() {
  const notify = useAdminToast();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("all");
  const { data, loading, error, reload } = useAdminLoad(
    () => adminSettlements({ page, limit: 20, status }),
    [page, status],
  );
  const [open, setOpen] = useState(false);
  const [agentId, setAgentId] = useState("");
  const [periodStart, setPeriodStart] = useState(firstDayOfMonth);
  const [periodEnd, setPeriodEnd] = useState(todayKey);
  const [remark, setRemark] = useState("");
  const [saving, setSaving] = useState(false);

  async function handleCreate() {
    if (!agentId) {
      notify("请选择代理", "error");
      return;
    }
    if (!periodStart || !periodEnd || periodStart > periodEnd) {
      notify("结算周期不正确", "error");
      return;
    }
    setSaving(true);
    try {
      await adminCreateSettlement({
        agentId,
        periodStart: `${periodStart}T00:00:00+08:00`,
        periodEnd: `${periodEnd}T23:59:59+08:00`,
        remark,
      });
      notify("结算单已生成", "success");
      setOpen(false);
      setRemark("");
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  }

  async function handlePaid(row: AdminSettlement) {
    if (!confirmAction(`确认结算单 #${row.id} 已打款 ${yuan(row.amountCents)} 元？`)) return;
    try {
      await adminMarkSettlementPaid(row.id);
      notify("已标记打款", "success");
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  }

  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 20)));

  return (
    <AdminPanel
      title="代理结算"
      description="按周期汇总代理待结算佣金并生成结算单；生成后佣金锁定为已结算，打款后完成闭环。"
      actions={
        <>
          <select className={`${inputClass} h-9 w-[132px]`} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="all">全部状态</option>
            <option value="pending">待打款</option>
            <option value="paid">已打款</option>
          </select>
          <AdminButton onClick={() => setOpen(true)}>生成结算单</AdminButton>
          <AdminButton variant="ghost" onClick={reload}>刷新</AdminButton>
        </>
      }
      bodyClassName="p-0"
    >
      {error ? <p className="px-5 py-4 text-[13px] text-[#b42318]">{error}</p> : null}
      {data ? (
        <div className="flex flex-wrap gap-4 border-b border-[#eef1f6] px-5 py-3 text-[12px] text-[#475467]">
          <span>待结算佣金：<b className="text-[#101828]">{yuan(data.pending.amountCents)} 元</b></span>
          <span>待结算笔数：<b className="text-[#101828]">{data.pending.commissions}</b></span>
          <span>涉及代理：<b className="text-[#101828]">{data.pending.agents}</b></span>
        </div>
      ) : null}
      {loading ? (
        <div className="grid min-h-[160px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
      ) : data && data.items.length > 0 ? (
        <div className="px-5 pb-2 pt-1">
          <AdminTable minWidth={1000}>
            <thead>
              <tr>
                <Th>单号</Th>
                <Th>代理</Th>
                <Th>结算周期</Th>
                <Th>佣金笔数</Th>
                <Th>结算金额</Th>
                <Th>状态</Th>
                <Th>创建时间</Th>
                <Th className="text-right">操作</Th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((row) => {
                const tone = settlementStatus(row.status);
                return (
                  <tr key={row.id} className="transition hover:bg-[#fafcff]">
                    <Td className="font-mono text-[12px]">#{row.id}</Td>
                    <Td>{row.agentName}</Td>
                    <Td className="text-[12px]">
                      {formatLocaleTime(row.periodStart)} ~ {formatLocaleTime(row.periodEnd)}
                    </Td>
                    <Td>{row.commissionCount}</Td>
                    <Td>¥ {yuan(row.amountCents)}</Td>
                    <Td><AdminBadge tone={tone.tone}>{tone.label}</AdminBadge></Td>
                    <Td className="text-[12px]">{formatLocaleTime(row.createTime)}</Td>
                    <Td className="text-right">
                      {row.status === "pending" ? (
                        <AdminButton size="sm" variant="text" onClick={() => void handlePaid(row)}>标记打款</AdminButton>
                      ) : (
                        <span className="text-[12px] text-[#7b8698]">{row.paidBy || "-"}</span>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </AdminTable>
          <AdminPagination page={page} totalPages={totalPages} total={data.total} onChange={setPage} />
        </div>
      ) : (
        <div className="p-5"><AdminEmpty>暂无结算单。</AdminEmpty></div>
      )}

      <AdminModal
        open={open}
        eyebrow="AGENT SETTLEMENT"
        title="生成结算单"
        description="仅汇总所选周期内状态为待结算的佣金，生成后不可重复结算。"
        onClose={() => setOpen(false)}
        width="620px"
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setOpen(false)}>取消</AdminButton>
            <AdminButton onClick={() => void handleCreate()} disabled={saving}>
              {saving ? "生成中..." : "生成结算单"}
            </AdminButton>
          </>
        }
      >
        <div className="grid gap-4">
          <AdminField label="代理" required>
            <select className={inputClass} value={agentId} onChange={(e) => setAgentId(e.target.value)}>
              <option value="">请选择代理</option>
              {(data?.agents ?? []).map((agent) => (
                <option key={agent.agentId} value={agent.agentId}>
                  {agent.name}（{agent.level === 1 ? "一级" : "二级"}）
                </option>
              ))}
            </select>
          </AdminField>
          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField label="开始日期" required>
              <input type="date" className={inputClass} value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} />
            </AdminField>
            <AdminField label="结束日期" required>
              <input type="date" className={inputClass} value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} />
            </AdminField>
          </div>
          <AdminField label="备注">
            <textarea className={textareaClass} rows={3} value={remark} onChange={(e) => setRemark(e.target.value)} />
          </AdminField>
        </div>
      </AdminModal>
    </AdminPanel>
  );
}

export function WithdrawalsSection() {
  const notify = useAdminToast();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("all");
  const { data, loading, error, reload } = useAdminLoad<AdminWithdrawalPage>(
    () => adminWithdrawals({ page, limit: 20, status }),
    [page, status],
  );

  async function handleReview(row: AdminWithdrawal, action: "approve" | "reject" | "paid") {
    let remark = "";
    if (action === "reject") {
      const input = window.prompt(`驳回代理「${row.agentName}」的提现申请，请填写原因`);
      if (input === null) return;
      remark = input;
      if (!remark.trim()) {
        notify("请填写驳回原因", "error");
        return;
      }
    } else if (!confirmAction(`确认将提现申请 #${row.id}（${yuan(row.amountCents)} 元）标记为${action === "approve" ? "已通过" : "已打款"}？`)) {
      return;
    }

    try {
      await adminReviewWithdrawal({ id: row.id, action, remark });
      notify("提现申请已更新", "success");
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  }

  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 20)));

  return (
    <AdminPanel
      title="提现审核"
      description="审核代理提现申请：通过后冻结金额，打款后计入已提现；驳回会释放冻结金额。"
      actions={
        <>
          <select className={`${inputClass} h-9 w-[132px]`} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="all">全部状态</option>
            <option value="pending">待审核</option>
            <option value="approved">已通过</option>
            <option value="paid">已打款</option>
            <option value="rejected">已驳回</option>
          </select>
          <AdminButton variant="ghost" onClick={reload}>刷新</AdminButton>
        </>
      }
      bodyClassName="p-0"
    >
      {error ? <p className="px-5 py-4 text-[13px] text-[#b42318]">{error}</p> : null}
      {loading ? (
        <div className="grid min-h-[160px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
      ) : data && data.items.length > 0 ? (
        <div className="px-5 pb-2 pt-1">
          <AdminTable minWidth={1000}>
            <thead>
              <tr>
                <Th>单号</Th>
                <Th>代理</Th>
                <Th>金额</Th>
                <Th>收款方式</Th>
                <Th>收款账号</Th>
                <Th>状态</Th>
                <Th>申请时间</Th>
                <Th className="text-right">操作</Th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((row) => {
                const tone = withdrawStatus(row.status);
                return (
                  <tr key={row.id} className="transition hover:bg-[#fafcff]">
                    <Td className="font-mono text-[12px]">#{row.id}</Td>
                    <Td>{row.agentName}</Td>
                    <Td>¥ {yuan(row.amountCents)}</Td>
                    <Td>{row.channel || "-"}</Td>
                    <Td className="font-mono text-[12px]">{row.account || "-"}</Td>
                    <Td><AdminBadge tone={tone.tone}>{tone.label}</AdminBadge></Td>
                    <Td className="text-[12px]">{formatLocaleTime(row.createTime)}</Td>
                    <Td className="text-right">
                      {row.status === "pending" ? (
                        <>
                          <AdminButton size="sm" variant="text" onClick={() => void handleReview(row, "approve")}>通过</AdminButton>
                          <AdminButton size="sm" variant="danger" onClick={() => void handleReview(row, "reject")}>驳回</AdminButton>
                        </>
                      ) : row.status === "approved" ? (
                        <>
                          <AdminButton size="sm" variant="text" onClick={() => void handleReview(row, "paid")}>标记打款</AdminButton>
                          <AdminButton size="sm" variant="danger" onClick={() => void handleReview(row, "reject")}>驳回</AdminButton>
                        </>
                      ) : (
                        <span className="text-[12px] text-[#7b8698]">{row.auditRemark || "-"}</span>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </AdminTable>
          <AdminPagination page={page} totalPages={totalPages} total={data.total} onChange={setPage} />
        </div>
      ) : (
        <div className="p-5"><AdminEmpty>暂无提现申请。</AdminEmpty></div>
      )}
    </AdminPanel>
  );
}
