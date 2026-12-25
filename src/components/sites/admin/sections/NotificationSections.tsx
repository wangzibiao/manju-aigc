"use client";

import { useState } from "react";

import { errorMessage, formatLocaleTime } from "@/lib/api/client";
import {
  adminNotificationCampaigns,
  adminPreviewNotification,
  adminSendNotification,
  type AdminNotificationPreview,
} from "@/lib/api/admin";
import {
  AdminBadge,
  AdminButton,
  AdminEmpty,
  AdminField,
  AdminPanel,
  AdminPagination,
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

const TYPE_LABELS: Record<string, string> = {
  system: "系统通知",
  activity: "活动通知",
  balance: "余额提醒",
};

const AUDIENCE_LABELS: Record<string, string> = {
  all: "全部用户",
  agent: "指定代理",
  custom: "指定用户",
};

type PushForm = {
  title: string;
  content: string;
  link: string;
  type: string;
  audience: string;
  audienceValue: string;
};

const emptyForm: PushForm = {
  title: "",
  content: "",
  link: "",
  type: "system",
  audience: "all",
  audienceValue: "",
};

export function NotificationsSection() {
  const notify = useAdminToast();
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useAdminLoad(
    () => adminNotificationCampaigns({ page, limit: 10 }),
    [page],
  );
  const [form, setForm] = useState<PushForm>(emptyForm);
  const [preview, setPreview] = useState<AdminNotificationPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [sending, setSending] = useState(false);
  const [tab, setTab] = useState<"push" | "records">("push");

  const records = data?.items ?? [];
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 10)));

  function update(patch: Partial<PushForm>) {
    setForm((current) => ({ ...current, ...patch }));
    setPreview(null);
  }

  async function handlePreview() {
    setPreviewing(true);
    try {
      const result = await adminPreviewNotification(form);
      setPreview(result);
    } catch (cause) {
      setPreview(null);
      notify(errorMessage(cause), "error");
    } finally {
      setPreviewing(false);
    }
  }

  async function handleSend() {
    if (preview && preview.count > 0) {
      if (!confirmAction(`确认向 ${preview.count} 位用户发送「${form.title}」？发送后不可撤回。`)) return;
    } else if (!confirmAction("尚未预览受众，仍要发送吗？")) {
      return;
    }

    setSending(true);
    try {
      const campaign = await adminSendNotification(form);
      notify(`已推送 ${campaign.recipientCount} 位用户`, "success");
      setForm(emptyForm);
      setPreview(null);
      setPage(1);
      reload();
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="grid gap-5">
      <AdminTabs
        tabs={[
          { key: "push", label: "批量推送" },
          { key: "records", label: "发送记录", badge: data?.total },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "push" ? (
      <AdminPanel
        title="批量推送"
        description="向站内用户发送系统、活动或余额通知；发送前可预览受众，发送后写入站内通知中心。"
        actions={<AdminButton variant="ghost" onClick={reload}>刷新记录</AdminButton>}
      >
        <div className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField label="通知标题" required>
              <input
                className={inputClass}
                placeholder="例如：双十一充值返点活动开启"
                value={form.title}
                onChange={(event) => update({ title: event.target.value })}
              />
            </AdminField>
            <AdminField label="通知类型">
              <select
                className={inputClass}
                value={form.type}
                onChange={(event) => update({ type: event.target.value })}
              >
                <option value="system">系统通知</option>
                <option value="activity">活动通知</option>
                <option value="balance">余额提醒</option>
              </select>
            </AdminField>
          </div>

          <AdminField label="通知内容" required hint="最多 2000 字，将展示在用户通知中心。">
            <textarea
              className={textareaClass}
              rows={4}
              value={form.content}
              onChange={(event) => update({ content: event.target.value })}
              placeholder="填写活动时间、权益与注意事项"
            />
          </AdminField>

          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField label="站内跳转链接" hint="留空则无跳转；仅支持站内路径，如 /account/points。">
              <input
                className={inputClass}
                placeholder="/account/points"
                value={form.link}
                onChange={(event) => update({ link: event.target.value })}
              />
            </AdminField>
            <AdminField label="推送范围">
              <select
                className={inputClass}
                value={form.audience}
                onChange={(event) => update({ audience: event.target.value, audienceValue: "" })}
              >
                <option value="all">全部用户</option>
                <option value="agent">指定代理的下级用户</option>
                <option value="custom">指定用户 ID</option>
              </select>
            </AdminField>
          </div>

          {form.audience === "agent" ? (
            <AdminField label="代理 ID" required hint="与代理管理中的代理 ID 一致。">
              <input
                className={inputClass}
                inputMode="numeric"
                placeholder="例如：12"
                value={form.audienceValue}
                onChange={(event) => update({ audienceValue: event.target.value })}
              />
            </AdminField>
          ) : null}

          {form.audience === "custom" ? (
            <AdminField label="用户 ID 列表" required hint="多个 ID 用逗号或换行分隔，单次最多 5000 个。">
              <textarea
                className={textareaClass}
                rows={3}
                value={form.audienceValue}
                onChange={(event) => update({ audienceValue: event.target.value })}
                placeholder="1001,1002,1003"
              />
            </AdminField>
          ) : null}

          {preview ? (
            <div className="rounded-xl border border-[#eef1f6] bg-[#fbfdff] px-4 py-3">
              <p className="text-[13px] text-[#0f172a]">
                受众：<strong>{preview.audienceLabel}</strong> · 预计 <strong>{preview.count}</strong> 位用户
              </p>
              {preview.sample.length > 0 ? (
                <p className="mt-1 text-[12px] text-[#667085]">
                  示例：{preview.sample.map((item) => `${item.name}（${item.id}）`).join("、")}
                </p>
              ) : (
                <p className="mt-1 text-[12px] text-[#b42318]">未匹配到用户，请检查筛选条件。</p>
              )}
            </div>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2">
            <AdminButton variant="ghost" onClick={() => void handlePreview()} disabled={previewing || sending}>
              {previewing ? "预览中..." : "预览受众"}
            </AdminButton>
            <AdminButton onClick={() => void handleSend()} disabled={sending || previewing}>
              {sending ? "发送中..." : "发送通知"}
            </AdminButton>
          </div>
        </div>
      </AdminPanel>
      ) : (
      <AdminPanel
        title="发送记录"
        description="每次批量推送的受众、人数与操作人，审计日志同步记录。"
        bodyClassName="p-0"
      >
        {error ? <p className="px-5 py-4 text-[13px] text-[#b42318]">{error}</p> : null}
        {loading ? (
          <div className="grid min-h-[140px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
        ) : records.length > 0 ? (
          <div className="px-5 pb-2 pt-1">
            <AdminTable minWidth={820}>
              <thead>
                <tr>
                  <Th>标题</Th>
                  <Th>类型</Th>
                  <Th>受众</Th>
                  <Th>接收人数</Th>
                  <Th>操作人</Th>
                  <Th>发送时间</Th>
                </tr>
              </thead>
              <tbody>
                {records.map((row) => (
                  <tr key={row.id} className="transition hover:bg-[#fafcff]">
                    <Td>
                      <strong className="block text-[13px] font-medium">{row.title}</strong>
                      <small className="block max-w-[360px] truncate text-[12px] text-[#7b8698]">{row.content}</small>
                    </Td>
                    <Td>
                      <AdminBadge tone={row.type === "activity" ? "orange" : row.type === "balance" ? "blue" : "gray"}>
                        {TYPE_LABELS[row.type] ?? row.type}
                      </AdminBadge>
                    </Td>
                    <Td className="text-[12px] text-[#667085]">
                      <span className="block">{AUDIENCE_LABELS[row.audience] ?? row.audience}</span>
                      {row.audience === "agent" && row.audienceValue ? (
                        <small className="block">代理 #{row.audienceValue}</small>
                      ) : null}
                    </Td>
                    <Td className="text-[13px] font-medium">{row.recipientCount}</Td>
                    <Td className="font-mono text-[12px] text-[#667085]">{row.createdBy || "-"}</Td>
                    <Td className="whitespace-nowrap text-[12px] text-[#667085]">
                      {formatLocaleTime(row.createTime)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </AdminTable>
            <AdminPagination page={data?.page ?? page} totalPages={totalPages} onChange={setPage} />
          </div>
        ) : (
          <div className="p-5"><AdminEmpty>暂无发送记录。</AdminEmpty></div>
        )}
      </AdminPanel>
      )}
    </div>
  );
}
