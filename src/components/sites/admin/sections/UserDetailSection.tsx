"use client";

import { useState } from "react";
import { errorMessage, formatLocaleTime } from "@/lib/api/client";
import {
  adminAdjustPoints,
  adminUserDetail,
  type AdminOrder,
  type AdminPointLog,
  type AdminUser,
} from "@/lib/api/admin";
import {
  AdminBadge,
  AdminButton,
  AdminEmpty,
  AdminField,
  AdminPanel,
  AdminTable,
  AdminTabs,
  Td,
  Th,
  confirmAction,
  inputClass,
  textareaClass,
  useAdminLoad,
  useAdminToast,
} from "../ui";

const ORDER_STATUS_LABELS: Record<string, string> = {
  pending: "待支付",
  processing: "处理中",
  paid: "已支付",
  success: "已支付",
  failed: "支付失败",
  error: "支付失败",
  canceled: "已取消",
  cancelled: "已取消",
  closed: "已关闭",
  expired: "已过期",
  refunded: "已退款",
  refunding: "退款中",
};

function orderStatusLabel(status: string): string {
  return ORDER_STATUS_LABELS[String(status || "").toLowerCase()] || status || "-";
}

function orderStatusTone(status: string): "green" | "orange" | "red" | "gray" {
  const key = String(status || "").toLowerCase();
  if (["paid", "success"].includes(key)) return "green";
  if (["failed", "error", "closed", "expired"].includes(key)) return "red";
  if (["canceled", "cancelled", "refunded"].includes(key)) return "gray";
  return "orange";
}

function formatAnyTime(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value === "number") return formatLocaleTime(value);
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function yuan(value: number | string | null | undefined): string {
  return `¥${(Number(value || 0) / 100).toFixed(2)}`;
}

function pickUser(raw: AdminUser | null): AdminUser | null {
  if (!raw) return null;
  const nested = (raw as unknown as { user?: AdminUser }).user;
  return nested && typeof nested === "object" ? nested : raw;
}

function pointLogTime(row: AdminPointLog): string {
  return formatAnyTime(row.create_time ?? row.createTime);
}

export function UserDetailSection({ userId, onBack }: { userId: number; onBack: () => void }) {
  const notify = useAdminToast();
  const { data, loading, error, reload } = useAdminLoad(() => adminUserDetail(userId), [userId]);
  const [points, setPoints] = useState("");
  const [remark, setRemark] = useState("");
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<"overview" | "adjust" | "logs" | "orders" | "related">("overview");

  const user = pickUser(data?.user ?? null);

  async function handleAdjust() {
    const delta = Number(points);
    if (!Number.isInteger(delta) || delta === 0) {
      notify("请输入非零整数点数（正数增加，负数扣减）", "error");
      return;
    }
    if (!remark.trim()) {
      notify("请填写调整原因", "error");
      return;
    }
    if (!confirmAction(`确定将用户 #${userId} 的点数调整为 ${delta > 0 ? "+" : ""}${delta} 吗？`)) return;

    setSaving(true);
    try {
      const result = await adminAdjustPoints(userId, delta, remark.trim());
      notify(
        result.afterPoints !== null
          ? `调点成功，当前余额 ${result.afterPoints}`
          : "调点成功，余额请稍后刷新确认",
        "success",
      );
      setPoints("");
      setRemark("");
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-4">
      <AdminPanel
        title={user ? `用户详情 · ${user.nickname || user.username}` : "用户详情"}
        description={`用户 #${userId} 的资料、点数流水与订单聚合。`}
        actions={
          <>
            <AdminButton size="sm" variant="ghost" onClick={onBack}>返回用户列表</AdminButton>
            <AdminButton size="sm" variant="ghost" onClick={reload}>刷新</AdminButton>
          </>
        }
      >
        <AdminTabs
          className="mb-4"
          tabs={[
            { key: "overview", label: "资料概览" },
            { key: "adjust", label: "点数调整" },
            { key: "logs", label: "点数流水", badge: data?.pointLogs.length },
            { key: "orders", label: "充值订单", badge: data?.orders.length },
            { key: "related", label: "作品 / 任务 / 工单" },
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === "overview" ? (
        <>
        {error ? (
          <div className="rounded-lg border border-[#fecdca] bg-[#fef3f2] px-4 py-3 text-[12px] text-[#d92d20]">{error}</div>
        ) : loading ? (
          <div className="grid min-h-[120px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
        ) : user ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <div className="rounded-xl border border-[#eef1f6] bg-[#fbfcfe] p-4 text-[13px] text-[#101828]">
              <p className="text-[12px] text-[#667085]">账号</p>
              <p className="mt-1 text-[15px] font-semibold text-[#0f172a]">{user.username}</p>
              <p className="mt-1">昵称：{user.nickname || "-"}</p>
            </div>
            <div className="rounded-xl border border-[#eef1f6] bg-[#fbfcfe] p-4 text-[13px] text-[#101828]">
              <p className="text-[12px] text-[#667085]">点数余额</p>
              <p className="mt-1 text-[22px] font-semibold text-[#0f172a]">{Number(user.points || 0)}</p>
              <p className="mt-1">状态：{Number(user.status) === 1 ? "正常" : "停用"}</p>
            </div>
            <div className="rounded-xl border border-[#eef1f6] bg-[#fbfcfe] p-4 text-[13px] text-[#101828]">
              <p className="text-[12px] text-[#667085]">联系与归属</p>
              <p className="mt-1">手机：{user.mobile || "-"}</p>
              <p className="mt-1">邮箱：{user.email || "-"}</p>
              <p className="mt-1">所属代理：{user.agent_name || user.agent_username || (Number(user.agent_id || 0) ? `代理 #${user.agent_id}` : "主站用户")}</p>
            </div>
            <div className="rounded-xl border border-[#eef1f6] bg-[#fbfcfe] p-4 text-[13px] text-[#101828]">
              <p className="text-[12px] text-[#667085]">注册时间</p>
              <p className="mt-1">{formatAnyTime(user.create_time)}</p>
              <p className="mt-1 text-[12px] text-[#98a2b3]">最近更新 {formatAnyTime(user.update_time)}</p>
            </div>
          </div>
        ) : (
          <AdminEmpty>未获取到用户资料，请确认用户 ID 是否正确。</AdminEmpty>
        )}
        {data?.errors?.length ? (
          <ul className="mt-3 grid gap-1 rounded-lg bg-[#fffaeb] px-4 py-3 text-[12px] text-[#b54708]">
            {data.errors.map((item) => <li key={item}>{item}</li>)}
          </ul>
        ) : null}
        </>
        ) : null}
      </AdminPanel>

      {tab === "adjust" ? (
      <AdminPanel
        title="点数调整"
        description="每次调点都会写入源站点数流水，并在本地审计日志留痕。"
      >
        <div className="grid gap-4 sm:grid-cols-[180px_1fr_auto] sm:items-end">
          <AdminField label="调整点数" required hint="正数增加，负数扣减，不能为 0。">
            <input
              className={inputClass}
              inputMode="numeric"
              placeholder="例如 100 或 -50"
              value={points}
              onChange={(event) => setPoints(event.target.value.replace(/[^\d-]/g, ""))}
            />
          </AdminField>
          <AdminField label="调整原因" required hint="必填，最多 200 字。">
            <textarea
              className={textareaClass}
              rows={3}
              placeholder="例如：活动补发 / 故障补偿"
              value={remark}
              onChange={(event) => setRemark(event.target.value.slice(0, 200))}
            />
          </AdminField>
          <AdminButton onClick={() => void handleAdjust()} disabled={saving}>
            {saving ? "提交中..." : "确认调整"}
          </AdminButton>
        </div>
      </AdminPanel>
      ) : null}

      {tab === "logs" ? (
      <AdminPanel title="点数流水" description="来自源站点数流水接口。" bodyClassName="p-0">
        {loading ? (
          <div className="grid min-h-[120px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
        ) : data && data.pointLogs.length > 0 ? (
          <div className="px-5 pb-3 pt-1">
            <AdminTable minWidth={860}>
              <thead>
                <tr>
                  <Th>时间</Th>
                  <Th>场景</Th>
                  <Th>上游渠道</Th>
                  <Th>变动</Th>
                  <Th>余额</Th>
                  <Th>备注</Th>
                </tr>
              </thead>
              <tbody>
                {data.pointLogs.map((row, index) => {
                  const delta = Number(row.points || 0);
                  const channel = [row.api_vendor, row.api_config_name].filter(Boolean).join(" · ");
                  return (
                    <tr key={`${row.id ?? "log"}-${index}`} className="transition hover:bg-[#fafcff]">
                      <Td className="whitespace-nowrap text-[12px] text-[#667085]">{pointLogTime(row)}</Td>
                      <Td>{row.scene || "-"}</Td>
                      <Td className="text-[12px] text-[#667085]">{channel || "-"}</Td>
                      <Td>
                        <span className={delta >= 0 ? "text-[#15803d]" : "text-[#b42318]"}>
                          {delta > 0 ? `+${delta}` : delta}
                        </span>
                      </Td>
                      <Td>{Number(row.balance || 0)}</Td>
                      <Td className="max-w-[320px] text-[12px] text-[#667085]">{row.remark || "-"}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </AdminTable>
          </div>
        ) : (
          <div className="p-5"><AdminEmpty>暂无点数流水。</AdminEmpty></div>
        )}
      </AdminPanel>
      ) : null}

      {tab === "orders" ? (
      <AdminPanel title="充值订单" description="来自源站用户订单接口。" bodyClassName="p-0">
        {loading ? (
          <div className="grid min-h-[120px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
        ) : data && data.orders.length > 0 ? (
          <div className="px-5 pb-3 pt-1">
            <AdminTable minWidth={820}>
              <thead>
                <tr>
                  <Th>订单号</Th>
                  <Th>套餐</Th>
                  <Th>点数</Th>
                  <Th>金额</Th>
                  <Th>状态</Th>
                  <Th>创建时间</Th>
                </tr>
              </thead>
              <tbody>
                {data.orders.map((row: AdminOrder) => (
                  <tr key={row.id} className="transition hover:bg-[#fafcff]">
                    <Td className="whitespace-nowrap font-mono text-[12px]">{row.order_no || `#${row.id}`}</Td>
                    <Td>{row.package_name || "-"}</Td>
                    <Td>{Number(row.points || 0)}</Td>
                    <Td>{yuan(row.amount)}</Td>
                    <Td><AdminBadge tone={orderStatusTone(row.status)}>{orderStatusLabel(row.status)}</AdminBadge></Td>
                    <Td className="whitespace-nowrap text-[12px] text-[#667085]">{formatAnyTime(row.create_time)}</Td>
                  </tr>
                ))}
              </tbody>
            </AdminTable>
          </div>
        ) : (
          <div className="p-5"><AdminEmpty>暂无充值订单。</AdminEmpty></div>
        )}
      </AdminPanel>
      ) : null}

      {tab === "related" ? (
      <AdminPanel title="作品 / 任务 / 工单">
        <p className="text-[13px] leading-6 text-[#667085]">
          源站暂未提供按用户聚合作品、创作任务与工单的接口，本页不展示占位假数据。相关接口开放后会在此补齐。
        </p>
      </AdminPanel>
      ) : null}
    </div>
  );
}
