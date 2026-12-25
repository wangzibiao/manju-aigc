"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { errorMessage, formatLocaleTime } from "@/lib/api/client";
import { normalizeAdminRole, permissionsForRole } from "@/lib/permissions";
import {
  adminAdjustPoints,
  adminAgentTree,
  adminAgents,
  adminAgentSites,
  adminCommissions,
  adminCreateOrderSupplement,
  adminDeleteAgent,
  adminDeleteAgentSite,
  adminDeleteUser,
  adminExportOrders,
  adminExportUsers,
  adminOrderSupplements,
  adminOrders,
  adminSaveAgent,
  adminSaveAgentSite,
  adminSaveUser,
  adminSession,
  adminSyncAgentBusiness,
  adminUpdateAgentRelation,
  adminUploadAgentSiteAsset,
  adminUsers,
  downloadBlob,
  getCachedAdmin,
  type AdminAgent,
  type AdminAgentSite,
  type AdminAgentTree,
  type AdminOrder,
  type AdminOrderSupplement,
  type AdminUser,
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
  useAdminCan,
  useAdminLoad,
  useAdminToast,
} from "../ui";

function readIsSuper(): boolean {
  return getCachedAdmin()?.role === "super_admin";
}

function yuan(value: number | string | null | undefined): string {
  return (Number(value || 0) / 100).toFixed(2);
}

function userAgentLabel(row: AdminUser): string {
  if (Number(row.agent_id || 0)) {
    return row.agent_name || row.agent_username || `代理 #${row.agent_id}`;
  }
  return "主站用户";
}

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
  const key = String(status || "").toLowerCase();
  return ORDER_STATUS_LABELS[key] || status || "-";
}

function orderStatusTone(status: string): "green" | "orange" | "red" | "gray" {
  const key = String(status || "").toLowerCase();
  if (["paid", "success"].includes(key)) return "green";
  if (["failed", "error", "closed", "expired"].includes(key)) return "red";
  if (["canceled", "cancelled", "refunded"].includes(key)) return "gray";
  return "orange";
}

const ORDER_CHANNEL_LABELS: Record<string, string> = {
  alipay: "支付宝",
  wechat: "微信支付",
  mini_virtual: "微信虚拟支付",
};

function orderChannelLabel(channel: string): string {
  return ORDER_CHANNEL_LABELS[channel] || channel || "-";
}

const COMMISSION_STATUS_LABELS: Record<string, string> = {
  pending: "待结算",
  settled: "已结算",
  paid: "已结算",
  success: "已结算",
  failed: "结算失败",
  canceled: "已取消",
  cancelled: "已取消",
};

function commissionStatusLabel(status: string): string {
  const key = String(status || "").toLowerCase();
  return COMMISSION_STATUS_LABELS[key] || status || "-";
}

function commissionStatusTone(status: string): "green" | "orange" | "red" | "gray" {
  const key = String(status || "").toLowerCase();
  if (["settled", "paid", "success"].includes(key)) return "green";
  if (["failed", "error"].includes(key)) return "red";
  if (["canceled", "cancelled"].includes(key)) return "gray";
  return "orange";
}

type UserForm = {
  username: string;
  password: string;
  nickname: string;
  mobile: string;
  email: string;
  points: number;
  remark: string;
  status: number;
};

const emptyUser: UserForm = {
  username: "",
  password: "",
  nickname: "",
  mobile: "",
  email: "",
  points: 0,
  remark: "",
  status: 1,
};

export function UsersSection() {
  const notify = useAdminToast();
  const router = useRouter();
  const [isSuper] = useState(readIsSuper);
  const canManage = useAdminCan("users:manage");
  const [page, setPage] = useState(1);
  const [agentScope, setAgentScope] = useState(0);
  useEffect(() => {
    void adminSession()
      .then((session) => setAgentScope(session.role === "agent" ? session.agent_id : 0))
      .catch(() => setAgentScope(0));
  }, []);
  const { data, loading, error, reload } = useAdminLoad(
    () => adminUsers({ page, limit: 20, agent_id: agentScope || undefined }),
    [page, agentScope],
  );
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState(0);
  const [originalPoints, setOriginalPoints] = useState(0);
  const [form, setForm] = useState<UserForm>(emptyUser);
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());

  function startCreate() {
    setEditingId(0);
    setOriginalPoints(0);
    setForm(emptyUser);
    setOpen(true);
  }

  function startEdit(row: AdminUser) {
    const currentPoints = Number(row.points || 0);
    setEditingId(row.id);
    setOriginalPoints(currentPoints);
    setForm({
      username: row.username || "",
      password: "",
      nickname: row.nickname || "",
      mobile: row.mobile || "",
      email: row.email || "",
      points: currentPoints,
      remark: row.remark || "",
      status: Number(row.status ?? 1),
    });
    setOpen(true);
  }

  async function handleSave() {
    if (!form.username.trim()) {
      notify("请填写用户名", "error");
      return;
    }
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        username: form.username.trim(),
        password: form.password,
        nickname: form.nickname,
        mobile: form.mobile,
        email: form.email,
        remark: form.remark,
        status: form.status,
      };
      const saved = await adminSaveUser(payload, editingId);
      const targetPoints = Math.round(Number(form.points) || 0);
      const delta = targetPoints - (editingId ? originalPoints : 0);
      if (isSuper && delta !== 0) {
        const targetId = editingId || Number(saved?.id || 0);
        if (targetId > 0) {
          await adminAdjustPoints(
            targetId,
            delta,
            editingId ? "编辑用户资料调整点数" : "创建用户初始点数",
          );
        }
      }
      notify("用户已保存", "success");
      setOpen(false);
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(row: AdminUser) {
    if (!confirmAction(`确定删除用户「${row.username}」吗？`)) return;
    try {
      await adminDeleteUser(row.id);
      notify("用户已删除", "success");
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  }

  async function handleExportUsers() {
    try {
      const blob = await adminExportUsers({
        agentId: agentScope || undefined,
        ids: selected.size > 0 ? [...selected] : undefined,
      });
      downloadBlob(blob, `users-${Date.now()}.csv`);
      notify("导出已开始下载", "success");
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  }

  function toggleUser(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <AdminPanel
      title="用户管理"
      actions={
        <>
          <AdminButton variant="ghost" onClick={() => void handleExportUsers()}>
            {selected.size > 0 ? `导出选中（${selected.size}）` : "导出 CSV"}
          </AdminButton>
          {canManage ? <AdminButton onClick={startCreate}>新增用户</AdminButton> : null}
          <AdminButton variant="ghost" onClick={reload}>刷新</AdminButton>
        </>
      }
      bodyClassName="p-0"
    >
      {error ? <p className="px-5 py-4 text-[13px] text-[#b42318]">{error}</p> : null}
      {loading ? (
        <div className="grid min-h-[160px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
      ) : data && data.list.length > 0 ? (
        <div className="px-5 pb-2 pt-1">
          <AdminTable minWidth={900}>
            <thead>
              <tr>
                <Th className="w-10">
                  <input
                    type="checkbox"
                    aria-label="全选当前页"
                    className="h-4 w-4 accent-[#2563eb]"
                    checked={selected.size === data.list.length}
                    onChange={() =>
                      setSelected((prev) =>
                        prev.size === data.list.length ? new Set() : new Set(data.list.map((row) => row.id)),
                      )
                    }
                  />
                </Th>
                <Th>ID</Th>
                <Th>用户名</Th>
                <Th>昵称</Th>
                {isSuper ? <Th>所属代理</Th> : null}
                <Th>点数</Th>
                <Th>状态</Th>
                <Th className="text-right">操作</Th>
              </tr>
            </thead>
            <tbody>
              {data.list.map((row) => (
                <tr key={row.id} className="transition hover:bg-[#fafcff]">
                  <Td>
                    <input
                      type="checkbox"
                      aria-label={`选择用户 ${row.username}`}
                      className="h-4 w-4 accent-[#2563eb]"
                      checked={selected.has(row.id)}
                      onChange={() => toggleUser(row.id)}
                    />
                  </Td>
                  <Td className="font-mono text-[12px]">{row.id}</Td>
                  <Td>{row.username}</Td>
                  <Td>{row.nickname}</Td>
                  {isSuper ? <Td>{userAgentLabel(row)}</Td> : null}
                  <Td>{row.points}</Td>
                  <Td>{Number(row.status) === 1 ? "正常" : "停用"}</Td>
                  <Td className="text-right">
                    <AdminButton size="sm" variant="text" onClick={() => router.push(`/admin/users/${row.id}`)}>详情</AdminButton>
                    {canManage ? (
                      <>
                        <AdminButton size="sm" variant="text" onClick={() => startEdit(row)}>编辑</AdminButton>
                        <AdminButton size="sm" variant="danger" onClick={() => void handleDelete(row)}>删除</AdminButton>
                      </>
                    ) : null}
                  </Td>
                </tr>
              ))}
            </tbody>
          </AdminTable>
          <AdminPagination
            page={data.page}
            totalPages={data.total_pages}
            onChange={(next) => {
              setPage(next);
              setSelected(new Set());
            }}
          />
        </div>
      ) : (
        <div className="p-5"><AdminEmpty>暂无用户。</AdminEmpty></div>
      )}

      <AdminModal
        open={open}
        eyebrow={editingId ? "USER EDIT" : "USER CREATE"}
        title={editingId ? "编辑用户" : "新增用户"}
        description={editingId ? "在弹窗里修改用户资料，保存后回到当前页。" : "填写用户资料后保存，页面不再常驻显示新增表单。"}
        onClose={() => setOpen(false)}
        width="720px"
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setOpen(false)}>取消</AdminButton>
            <AdminButton onClick={() => void handleSave()} disabled={saving}>
              {saving ? "保存中..." : editingId ? "保存修改" : "保存用户"}
            </AdminButton>
          </>
        }
      >
        <div className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField label="用户名" required>
              <input
                className={inputClass}
                placeholder="用户名"
                value={form.username}
                disabled={Boolean(editingId)}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
              />
            </AdminField>
            <AdminField label="登录密码" hint={editingId ? "留空表示不修改密码" : "至少 6 位"}>
              <input
                type="password"
                className={inputClass}
                placeholder={editingId ? "新密码，留空不修改" : "登录密码，至少6位"}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
            </AdminField>
            <AdminField label="昵称">
              <input className={inputClass} placeholder="昵称" value={form.nickname} onChange={(e) => setForm({ ...form, nickname: e.target.value })} />
            </AdminField>
            <AdminField label="手机号">
              <input className={inputClass} placeholder="手机号" value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} />
            </AdminField>
            <AdminField label="邮箱">
              <input className={inputClass} placeholder="邮箱" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </AdminField>
            {isSuper ? (
              <AdminField label="点数" hint="保存时按差额写入点数流水">
                <input type="number" className={inputClass} placeholder="点数" value={form.points} onChange={(e) => setForm({ ...form, points: Number(e.target.value) })} />
              </AdminField>
            ) : null}
            <AdminField label="状态">
              <select className={inputClass} value={form.status} onChange={(e) => setForm({ ...form, status: Number(e.target.value) })}>
                <option value={1}>正常</option>
                <option value={0}>停用</option>
              </select>
            </AdminField>
          </div>
          <AdminField label="备注">
            <textarea className={textareaClass} rows={4} placeholder="备注" value={form.remark} onChange={(e) => setForm({ ...form, remark: e.target.value })} />
          </AdminField>
        </div>
      </AdminModal>
    </AdminPanel>
  );
}

type AgentForm = {
  username: string;
  password: string;
  name: string;
  contact_name: string;
  mobile: string;
  wechat: string;
  commission_rate: number;
  status: number;
};

const emptyAgent: AgentForm = {
  username: "",
  password: "",
  name: "",
  contact_name: "",
  mobile: "",
  wechat: "",
  commission_rate: 0,
  status: 1,
};

export function AgentsSection() {
  const notify = useAdminToast();
  const [isAgentRole] = useState(() => getCachedAdmin()?.role === "agent");
  const { data, loading, error, reload } = useAdminLoad(adminAgents, []);
  const tree = useAdminLoad<AdminAgentTree>(adminAgentTree, []);
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState(0);
  const [form, setForm] = useState<AgentForm>(emptyAgent);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [relation, setRelation] = useState<{
    agentId: string;
    parentAgentId: string;
    subRate: number;
  } | null>(null);
  const [relationSaving, setRelationSaving] = useState(false);

  const nodeMap = new Map((tree.data?.items ?? []).map((item) => [item.agentId, item]));
  const parentOptions = (tree.data?.items ?? []).filter(
    (item) => item.level === 1 && !item.parentAgentId,
  );

  function startCreate() {
    setEditingId(0);
    setForm(emptyAgent);
    setOpen(true);
  }

  function startEdit(row: AdminAgent) {
    setEditingId(row.id);
    setForm({
      username: row.username || "",
      password: "",
      name: row.name || "",
      contact_name: row.contact_name || "",
      mobile: row.mobile || "",
      wechat: row.wechat || "",
      commission_rate: Number(row.commission_rate || 0),
      status: Number(row.status ?? 1),
    });
    setOpen(true);
  }

  async function handleSave() {
    if (!form.username.trim()) {
      notify("请填写代理账号", "error");
      return;
    }
    setSaving(true);
    try {
      await adminSaveAgent({ ...form }, editingId);
      notify("代理已保存", "success");
      setOpen(false);
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(row: AdminAgent) {
    if (!confirmAction(`确定停用代理「${row.name || row.username}」吗？`)) return;
    try {
      await adminDeleteAgent(row.id);
      notify("代理已停用", "success");
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  }

  async function handleCopy(code: string) {
    const value = String(code || "").trim();
    if (!value) {
      notify("暂无可复制内容", "error");
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      notify("已复制", "success");
    } catch {
      notify("复制失败，请手动复制", "error");
    }
  }

  function openRelation(row: AdminAgent) {
    const node = nodeMap.get(String(row.id));
    setRelation({
      agentId: String(row.id),
      parentAgentId: node?.parentAgentId ?? "",
      subRate: node?.subRate ?? 0,
    });
  }

  async function handleSaveRelation() {
    if (!relation) return;
    setRelationSaving(true);
    try {
      await adminUpdateAgentRelation(relation);
      notify("代理层级已保存", "success");
      setRelation(null);
      tree.reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setRelationSaving(false);
    }
  }

  async function handleSync() {
    setSyncing(true);
    try {
      const result = await adminSyncAgentBusiness();
      if (result.errors.length > 0) {
        notify(`部分同步失败：${result.errors.join("；")}`, "error");
      } else {
        notify(`已同步 ${result.commissionCount} 条佣金、${result.subCount} 条二级分佣、${result.siteCount} 个站点`, "success");
      }
      tree.reload();
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setSyncing(false);
    }
  }

  function agentName(agentId: string): string {
    if (!agentId) return "平台直营";
    const numeric = Number(agentId);
    const row = data?.find((item) => item.id === numeric);
    return row?.name || row?.username || `代理 #${agentId}`;
  }

  return (
    <AdminPanel
      title="代理管理"
      description="创建轻度贴牌代理账号，维护两级代理关系与佣金比例；代理登录后只看到自己的体系数据。"
      actions={
        <>
          {isAgentRole ? null : <AdminButton onClick={startCreate}>新增代理</AdminButton>}
          {isAgentRole ? null : (
            <AdminButton variant="ghost" onClick={() => void handleSync()} disabled={syncing}>
              {syncing ? "同步中..." : "同步源站"}
            </AdminButton>
          )}
          <AdminButton variant="ghost" onClick={reload}>刷新</AdminButton>
        </>
      }
      bodyClassName="p-0"
    >
      {error ? <p className="px-5 py-4 text-[13px] text-[#b42318]">{error}</p> : null}
      {tree.data?.error ? (
        <p className="mx-5 mt-3 rounded-lg bg-[#fffaeb] px-4 py-2 text-[12px] text-[#b54708]">
          代理数据同步失败：{tree.data.error}，当前展示本地缓存。
        </p>
      ) : null}
      {loading ? (
        <div className="grid min-h-[160px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
      ) : data && data.length > 0 ? (
        <div className="px-5 pb-2 pt-1">
          <AdminTable minWidth={1120}>
            <thead>
              <tr>
                <Th>ID</Th>
                <Th>账号</Th>
                <Th>推广码</Th>
                <Th>代理名称</Th>
                <Th>层级</Th>
                <Th>上级代理</Th>
                <Th>联系</Th>
                <Th>默认佣金</Th>
                <Th>二级佣金</Th>
                <Th>状态</Th>
                <Th className="text-right">操作</Th>
              </tr>
            </thead>
            <tbody>
              {data.map((row) => {
                const node = nodeMap.get(String(row.id));
                const level = node?.level ?? 1;
                return (
                  <tr key={row.id} className="transition hover:bg-[#fafcff]">
                    <Td className="font-mono text-[12px]">{row.id}</Td>
                    <Td>{row.username}</Td>
                    <Td>
                      <button
                        type="button"
                        className="rounded bg-[#f2f4f7] px-2 py-1 font-mono text-[12px] text-[#475467] transition hover:bg-[#eff4ff] hover:text-[#2563eb]"
                        onClick={() => void handleCopy(row.agent_code)}
                      >
                        {row.agent_code || "-"}
                      </button>
                    </Td>
                    <Td>{row.name || "-"}</Td>
                    <Td>
                      <AdminBadge tone={level === 1 ? "green" : "gray"}>
                        {level === 1 ? "一级代理" : "二级代理"}
                      </AdminBadge>
                    </Td>
                    <Td>{node?.parentAgentId ? agentName(node.parentAgentId) : "平台直营"}</Td>
                    <Td>{row.mobile || row.wechat || "-"}</Td>
                    <Td>{Number(row.commission_rate || 0).toFixed(2)}%</Td>
                    <Td>
                      {node && node.children > 0
                        ? `${node.subRate.toFixed(2)}%（${node.children} 个下级）`
                        : "-"}
                    </Td>
                    <Td>
                      <AdminBadge tone={Number(row.status) === 1 ? "green" : "gray"}>
                        {Number(row.status) === 1 ? "启用" : "停用"}
                      </AdminBadge>
                    </Td>
                    <Td className="text-right">
                      {isAgentRole ? null : (
                        <AdminButton size="sm" variant="text" onClick={() => startEdit(row)}>编辑</AdminButton>
                      )}
                      <AdminButton size="sm" variant="text" onClick={() => openRelation(row)}>层级</AdminButton>
                      {isAgentRole ? null : (
                        <AdminButton size="sm" variant="danger" onClick={() => void handleDelete(row)}>停用</AdminButton>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </AdminTable>
        </div>
      ) : (
        <div className="p-5"><AdminEmpty>暂无代理。</AdminEmpty></div>
      )}

      <AdminModal
        open={Boolean(relation)}
        eyebrow="AGENT HIERARCHY"
        title="设置代理层级"
        description="仅支持两级代理：一级代理可发展二级代理，二级代理不能再发展下级。"
        onClose={() => setRelation(null)}
        width="620px"
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setRelation(null)}>取消</AdminButton>
            <AdminButton onClick={() => void handleSaveRelation()} disabled={relationSaving}>
              {relationSaving ? "保存中..." : "保存层级"}
            </AdminButton>
          </>
        }
      >
        {relation ? (
          <div className="grid gap-4">
            <div className="rounded-lg bg-[#f8fafc] px-4 py-2 text-[12px] text-[#475467]">
              代理：{agentName(relation.agentId)}
            </div>
            <AdminField label="上级代理" hint="选择「平台直营」表示一级代理；仅一级代理可作为上级。">
              <select
                className={inputClass}
                value={relation.parentAgentId}
                onChange={(e) => setRelation({ ...relation, parentAgentId: e.target.value })}
              >
                <option value="">平台直营（一级代理）</option>
                {parentOptions
                  .filter((item) => item.agentId !== relation.agentId)
                  .map((item) => (
                    <option key={item.agentId} value={item.agentId}>
                      {item.name || item.username}（{item.agentCode || item.agentId}）
                    </option>
                  ))}
              </select>
            </AdminField>
            <AdminField
              label="二级佣金比例（%）"
              hint="该代理从直属下级代理产生的佣金中分成的比例；二级代理不能再发展下级，此项不生效。"
            >
              <input
                type="number"
                step="0.01"
                min={0}
                max={100}
                className={inputClass}
                value={relation.subRate}
                disabled={Boolean(relation.parentAgentId)}
                onChange={(e) => setRelation({ ...relation, subRate: Number(e.target.value) })}
              />
            </AdminField>
          </div>
        ) : null}
      </AdminModal>

      <AdminModal
        open={open}
        eyebrow={editingId ? "AGENT EDIT" : "AGENT CREATE"}
        title={editingId ? "编辑代理" : "新增代理"}
        description="代理账号、联系方式和默认佣金统一在弹窗里维护。"
        onClose={() => setOpen(false)}
        width="720px"
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setOpen(false)}>取消</AdminButton>
            <AdminButton onClick={() => void handleSave()} disabled={saving}>
              {saving ? "保存中..." : editingId ? "保存修改" : "创建代理"}
            </AdminButton>
          </>
        }
      >
        <div className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField label="代理登录账号" required>
              <input
                className={inputClass}
                placeholder="代理登录账号"
                value={form.username}
                disabled={Boolean(editingId)}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
              />
            </AdminField>
            <AdminField label="登录密码" hint={editingId ? "留空表示不修改密码" : "至少 6 位"}>
              <input
                type="password"
                className={inputClass}
                placeholder={editingId ? "留空不修改密码" : "代理登录密码，至少6位"}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
            </AdminField>
            <AdminField label="代理名称">
              <input className={inputClass} placeholder="代理名称 / 品牌主体" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </AdminField>
            <AdminField label="联系人">
              <input className={inputClass} placeholder="联系人" value={form.contact_name} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} />
            </AdminField>
            <AdminField label="手机号">
              <input className={inputClass} placeholder="手机号" value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} />
            </AdminField>
            <AdminField label="微信号">
              <input className={inputClass} placeholder="微信号" value={form.wechat} onChange={(e) => setForm({ ...form, wechat: e.target.value })} />
            </AdminField>
            <AdminField
              label="默认佣金比例（%）"
              hint="用户通过该代理域名支付成功后，默认按这个比例给代理计算佣金。填 0 表示不产生佣金。"
            >
              <input
                type="number"
                step="0.01"
                min={0}
                max={100}
                className={inputClass}
                placeholder="例如 20，表示订单实付金额的 20%"
                value={form.commission_rate}
                onChange={(e) => setForm({ ...form, commission_rate: Number(e.target.value) })}
              />
            </AdminField>
            <AdminField label="状态">
              <select className={inputClass} value={form.status} onChange={(e) => setForm({ ...form, status: Number(e.target.value) })}>
                <option value={1}>启用</option>
                <option value={0}>停用</option>
              </select>
            </AdminField>
          </div>
        </div>
      </AdminModal>
    </AdminPanel>
  );
}

type SiteForm = {
  agent_id: number;
  domain: string;
  brand_name: string;
  logo_text: string;
  logo_url: string;
  browser_title: string;
  favicon_url: string;
  brand_subtitle: string;
  footer_name: string;
  customer_service_wechat: string;
  customer_service_qrcode: string;
  status: number;
};

const emptySite: SiteForm = {
  agent_id: 0,
  domain: "",
  brand_name: "",
  logo_text: "",
  logo_url: "",
  browser_title: "",
  favicon_url: "",
  brand_subtitle: "",
  footer_name: "",
  customer_service_wechat: "",
  customer_service_qrcode: "",
  status: 1,
};

export function AgentSitesSection() {
  const notify = useAdminToast();
  const [isAgentRole] = useState(() => getCachedAdmin()?.role === "agent");
  const canManage = useAdminCan("agents:manage") && !isAgentRole;
  const { data, loading, error, reload } = useAdminLoad(adminAgentSites, []);
  const { data: agents } = useAdminLoad(adminAgents, []);
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState(0);
  const [form, setForm] = useState<SiteForm>(emptySite);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState("");

  function startCreate() {
    setEditingId(0);
    setForm(emptySite);
    setOpen(true);
  }

  function startEdit(row: AdminAgentSite) {
    setEditingId(row.id);
    setForm({
      agent_id: Number(row.agent_id || 0),
      domain: row.domain || "",
      brand_name: row.brand_name || "",
      logo_text: row.logo_text || "",
      logo_url: row.logo_url || "",
      browser_title: row.browser_title || "",
      favicon_url: row.favicon_url || "",
      brand_subtitle: row.brand_subtitle || "",
      footer_name: row.footer_name || "",
      customer_service_wechat: row.customer_service_wechat || "",
      customer_service_qrcode: row.customer_service_qrcode || "",
      status: Number(row.status ?? 1),
    });
    setOpen(true);
  }

  async function handleUpload(file: File | null, field: "logo_url" | "favicon_url", kind: "image" | "favicon") {
    if (!file) return;
    setUploading(field);
    try {
      const result = await adminUploadAgentSiteAsset(file, kind);
      setForm((current) => ({ ...current, [field]: result.url }));
      notify("图片已上传", "success");
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setUploading("");
    }
  }

  async function handleSave() {
    if (!form.agent_id) {
      notify("请选择代理", "error");
      return;
    }
    if (!form.domain.trim()) {
      notify("请填写绑定域名", "error");
      return;
    }
    setSaving(true);
    try {
      await adminSaveAgentSite({ ...form }, editingId);
      notify("贴牌站点已保存", "success");
      setOpen(false);
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(row: AdminAgentSite) {
    if (!confirmAction(`确定删除站点「${row.domain}」吗？`)) return;
    try {
      await adminDeleteAgentSite(row.id);
      notify("站点已删除", "success");
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    }
  }

  return (
    <AdminPanel
      title="贴牌站点"
      description="绑定代理域名和前台品牌信息，用户从该域名注册会自动归属代理。"
      actions={
        <>
          {canManage ? <AdminButton onClick={startCreate}>新增站点</AdminButton> : null}
          <AdminButton variant="ghost" onClick={reload}>刷新</AdminButton>
        </>
      }
      bodyClassName="p-0"
    >
      {error ? <p className="px-5 py-4 text-[13px] text-[#b42318]">{error}</p> : null}
      {loading ? (
        <div className="grid min-h-[160px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
      ) : data && data.length > 0 ? (
        <div className="px-5 pb-2 pt-1">
          <AdminTable minWidth={760}>
            <thead>
              <tr>
                <Th>ID</Th>
                <Th>域名</Th>
                <Th>代理</Th>
                <Th>品牌</Th>
                <Th>状态</Th>
                <Th className="text-right">操作</Th>
              </tr>
            </thead>
            <tbody>
              {data.map((row) => (
                <tr key={row.id} className="transition hover:bg-[#fafcff]">
                  <Td className="font-mono text-[12px]">{row.id}</Td>
                  <Td className="font-medium">{row.domain}</Td>
                  <Td>{row.agent_name || row.agent_id}</Td>
                  <Td>{row.brand_name || "-"}</Td>
                  <Td>
                    <AdminBadge tone={Number(row.status) === 1 ? "green" : "gray"}>
                      {Number(row.status) === 1 ? "启用" : "停用"}
                    </AdminBadge>
                  </Td>
                  <Td className="text-right">
                    {canManage ? (
                      <>
                        <AdminButton size="sm" variant="text" onClick={() => startEdit(row)}>编辑</AdminButton>
                        <AdminButton size="sm" variant="danger" onClick={() => void handleDelete(row)}>删除</AdminButton>
                      </>
                    ) : (
                      <span className="text-[12px] text-[#7b8698]">仅查看</span>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </AdminTable>
        </div>
      ) : (
        <div className="p-5"><AdminEmpty>暂无贴牌站点。</AdminEmpty></div>
      )}

      <AdminModal
        open={open}
        eyebrow={editingId ? "SITE EDIT" : "SITE CREATE"}
        title={editingId ? "编辑站点" : "新增站点"}
        description="绑定代理域名，代理登录后再维护自己的品牌信息。"
        onClose={() => setOpen(false)}
        width="780px"
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setOpen(false)}>取消</AdminButton>
            <AdminButton onClick={() => void handleSave()} disabled={saving}>
              {saving ? "保存中..." : editingId ? "保存站点" : "创建站点"}
            </AdminButton>
          </>
        }
      >
        <div className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField label="归属代理" required>
              <select className={inputClass} value={form.agent_id} onChange={(e) => setForm({ ...form, agent_id: Number(e.target.value) })}>
                <option value={0}>请选择代理</option>
                {(agents ?? []).map((agent) => (
                  <option key={agent.id} value={agent.id}>{agent.name || agent.username}</option>
                ))}
              </select>
            </AdminField>
            <AdminField label="绑定域名" required hint="例如 manju.example.com">
              <input className={inputClass} value={form.domain} onChange={(e) => setForm({ ...form, domain: e.target.value })} />
            </AdminField>
            <AdminField label="品牌名称">
              <input className={inputClass} value={form.brand_name} onChange={(e) => setForm({ ...form, brand_name: e.target.value })} />
            </AdminField>
            <AdminField label="Logo 文字">
              <input className={inputClass} value={form.logo_text} onChange={(e) => setForm({ ...form, logo_text: e.target.value })} />
            </AdminField>
            <AdminField label="浏览器标题">
              <input className={inputClass} value={form.browser_title} onChange={(e) => setForm({ ...form, browser_title: e.target.value })} />
            </AdminField>
            <AdminField label="页脚名称">
              <input className={inputClass} value={form.footer_name} onChange={(e) => setForm({ ...form, footer_name: e.target.value })} />
            </AdminField>
          </div>
          <AdminField label="品牌副标题">
            <input className={inputClass} value={form.brand_subtitle} onChange={(e) => setForm({ ...form, brand_subtitle: e.target.value })} />
          </AdminField>
          <AdminField label="Logo 图片" hint="上传后自动填充地址。">
            <input type="file" accept="image/*" className="block w-full text-[13px]" onChange={(e) => void handleUpload(e.target.files?.[0] ?? null, "logo_url", "image")} />
            <input className={`${inputClass} mt-2`} value={form.logo_url} onChange={(e) => setForm({ ...form, logo_url: e.target.value })} />
          </AdminField>
          <AdminField label="Favicon" hint="上传后自动填充地址。">
            <input type="file" accept="image/*,.ico" className="block w-full text-[13px]" onChange={(e) => void handleUpload(e.target.files?.[0] ?? null, "favicon_url", "favicon")} />
            <input className={`${inputClass} mt-2`} value={form.favicon_url} onChange={(e) => setForm({ ...form, favicon_url: e.target.value })} />
          </AdminField>
          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField label="客服微信号">
              <input className={inputClass} value={form.customer_service_wechat} onChange={(e) => setForm({ ...form, customer_service_wechat: e.target.value })} />
            </AdminField>
            <AdminField label="客服二维码">
              <input className={inputClass} value={form.customer_service_qrcode} onChange={(e) => setForm({ ...form, customer_service_qrcode: e.target.value })} />
            </AdminField>
          </div>
          <AdminField label="状态">
            <select className={inputClass} value={form.status} onChange={(e) => setForm({ ...form, status: Number(e.target.value) })}>
              <option value={1}>启用</option>
              <option value={0}>停用</option>
            </select>
          </AdminField>
          {uploading ? <p className="text-[12px] text-[#2563eb]">图片上传中...</p> : null}
        </div>
      </AdminModal>
    </AdminPanel>
  );
}

export function CommissionsSection() {
  const { data, loading, error, reload } = useAdminLoad(adminCommissions, []);

  return (
    <AdminPanel
      title="佣金记录"
      description="支付成功后按订单实付金额和代理佣金比例自动生成。"
      actions={<AdminButton variant="ghost" onClick={reload}>刷新</AdminButton>}
      bodyClassName="p-0"
    >
      {error ? <p className="px-5 py-4 text-[13px] text-[#b42318]">{error}</p> : null}
      {loading ? (
        <div className="grid min-h-[160px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
      ) : data && data.length > 0 ? (
        <div className="px-5 pb-2 pt-1">
          <AdminTable minWidth={960}>
            <thead>
              <tr>
                <Th>ID</Th>
                <Th>代理</Th>
                <Th>用户</Th>
                <Th>订单号</Th>
                <Th>订单金额</Th>
                <Th>比例</Th>
                <Th>佣金</Th>
                <Th>状态</Th>
                <Th>时间</Th>
              </tr>
            </thead>
            <tbody>
              {data.map((row) => (
                <tr key={row.id} className="transition hover:bg-[#fafcff]">
                  <Td className="font-mono text-[12px]">{row.id}</Td>
                  <Td>{row.agent_name || row.agent_id}</Td>
                  <Td>{row.user_nickname || row.user_username || row.user_id}</Td>
                  <Td className="font-mono text-[12px]">{row.order_no}</Td>
                  <Td>¥{yuan(row.amount)}</Td>
                  <Td>{Number(row.commission_rate || 0).toFixed(2)}%</Td>
                  <Td className="font-medium">¥{yuan(row.commission_amount)}</Td>
                  <Td>
                    <AdminBadge tone={commissionStatusTone(row.status)}>{commissionStatusLabel(row.status)}</AdminBadge>
                  </Td>
                  <Td className="whitespace-nowrap text-[12px] text-[#667085]">{formatLocaleTime(row.create_time)}</Td>
                </tr>
              ))}
            </tbody>
          </AdminTable>
        </div>
      ) : (
        <div className="p-5"><AdminEmpty>暂无佣金记录。</AdminEmpty></div>
      )}
    </AdminPanel>
  );
}

export function OrdersSection() {
  const notify = useAdminToast();
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [channel, setChannel] = useState("");
  const { data, loading, error, reload } = useAdminLoad(
    () => adminOrders({ page, limit: 20, keyword: search, status, channel }),
    [page, search, status, channel],
  );
  const [detail, setDetail] = useState<AdminOrder | null>(null);
  const [supplements, setSupplements] = useState<AdminOrderSupplement[]>([]);
  const [supplementsLoading, setSupplementsLoading] = useState(false);
  const [supplementTarget, setSupplementTarget] = useState<AdminOrder | null>(null);
  const [supplementForm, setSupplementForm] = useState({ points: "", amount: "", reason: "" });
  const [supplementSaving, setSupplementSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const canManage = permissionsForRole(normalizeAdminRole(getCachedAdmin()?.role)).includes("trade:manage");

  const list: AdminOrder[] = Array.isArray(data) ? data : data?.list ?? [];
  const summary = Array.isArray(data) ? undefined : data?.summary;
  const totalPages = Array.isArray(data) ? 1 : data?.total_pages ?? 1;
  const currentPage = Array.isArray(data) ? 1 : data?.page ?? page;

  function handleQuery() {
    setPage(1);
    setSearch(keyword.trim());
    setSelected(new Set());
  }

  function handleReset() {
    setKeyword("");
    setSearch("");
    setStatus("");
    setChannel("");
    setPage(1);
    setSelected(new Set());
  }

  async function loadSupplements(orderNo: string) {
    setSupplementsLoading(true);
    try {
      const result = await adminOrderSupplements({ orderNo, limit: 20 });
      setSupplements(result.items);
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setSupplementsLoading(false);
    }
  }

  function openDetail(row: AdminOrder) {
    setDetail(row);
    setSupplements([]);
    void loadSupplements(row.order_no);
  }

  function openSupplement(row: AdminOrder) {
    setSupplementTarget(row);
    setSupplementForm({
      points: String(row.points || 0),
      amount: (Number(row.amount || 0) / 100).toFixed(2),
      reason: "",
    });
  }

  async function handleSupplement() {
    if (!supplementTarget) return;
    const points = Number(supplementForm.points);
    const amount = Number(supplementForm.amount);
    if (!Number.isInteger(points) || points <= 0) {
      notify("补单点数必须是正整数", "error");
      return;
    }
    if (!Number.isFinite(amount) || amount < 0) {
      notify("补单金额不合法", "error");
      return;
    }
    if (!supplementForm.reason.trim()) {
      notify("请填写补单原因", "error");
      return;
    }
    setSupplementSaving(true);
    try {
      await adminCreateOrderSupplement({
        orderNo: supplementTarget.order_no,
        userId: supplementTarget.user_id,
        agentId: supplementTarget.agent_id ? String(supplementTarget.agent_id) : "",
        points,
        amountCents: Math.round(amount * 100),
        reason: supplementForm.reason.trim(),
      });
      notify("补单成功，点数已写入用户账户", "success");
      setSupplementTarget(null);
      reload();
      if (detail?.order_no === supplementTarget.order_no) {
        void loadSupplements(detail.order_no);
      }
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setSupplementSaving(false);
    }
  }

  async function handleExport(ids?: string[]) {
    setExporting(true);
    try {
      const blob = await adminExportOrders({ keyword: search, status, channel, ids });
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      downloadBlob(blob, `orders-${stamp}.csv`);
      notify(ids?.length ? "选中订单已开始下载" : "对账 CSV 已开始下载", "success");
    } catch (cause) {
      notify(errorMessage(cause), "error");
    } finally {
      setExporting(false);
    }
  }

  function toggleOrder(orderNo: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(orderNo)) next.delete(orderNo);
      else next.add(orderNo);
      return next;
    });
  }

  return (
    <AdminPanel
      title="充值订单"
      description="查看套餐充值的下单、支付和到账状态。"
      actions={
        <>
          <input
            className={`${inputClass} w-[210px]`}
            placeholder="订单号 / 用户 / 交易号"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") handleQuery();
            }}
          />
          <select className={`${inputClass} w-[130px]`} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">全部状态</option>
            <option value="pending">待支付</option>
            <option value="processing">处理中</option>
            <option value="paid">已支付</option>
            <option value="failed">支付失败</option>
            <option value="closed">已关闭</option>
            <option value="refunded">已退款</option>
          </select>
          <select className={`${inputClass} w-[150px]`} value={channel} onChange={(e) => { setChannel(e.target.value); setPage(1); }}>
            <option value="">全部渠道</option>
            <option value="alipay">支付宝</option>
            <option value="wechat">微信支付</option>
            <option value="mini_virtual">微信虚拟支付</option>
          </select>
          <AdminButton onClick={handleQuery}>查询</AdminButton>
          <AdminButton variant="ghost" onClick={handleReset}>重置</AdminButton>
          <AdminButton variant="ghost" onClick={() => void handleExport()} disabled={exporting}>
            {exporting ? "导出中..." : "导出对账 CSV"}
          </AdminButton>
          {selected.size > 0 ? (
            <AdminButton variant="ghost" onClick={() => void handleExport([...selected])} disabled={exporting}>
              导出选中（{selected.size}）
            </AdminButton>
          ) : null}
        </>
      }
      bodyClassName="p-0"
    >
      <div className="grid gap-3 border-b border-[#eef1f6] px-5 py-4 sm:grid-cols-4">
        <div className="rounded-xl bg-[#f8fafc] px-4 py-3">
          <p className="text-[12px] text-[#667085]">订单总数</p>
          <p className="mt-1 text-[20px] font-semibold text-[#0f172a]">{summary?.order_count ?? 0}</p>
        </div>
        <div className="rounded-xl bg-[#ecfdf3] px-4 py-3">
          <p className="text-[12px] text-[#667085]">已支付订单</p>
          <p className="mt-1 text-[20px] font-semibold text-[#15803d]">{summary?.paid_count ?? 0}</p>
        </div>
        <div className="rounded-xl bg-[#eff4ff] px-4 py-3">
          <p className="text-[12px] text-[#667085]">已支付金额</p>
          <p className="mt-1 text-[20px] font-semibold text-[#2563eb]">¥{yuan(summary?.paid_amount)}</p>
        </div>
        <div className="rounded-xl bg-[#fffaeb] px-4 py-3">
          <p className="text-[12px] text-[#667085]">待支付订单</p>
          <p className="mt-1 text-[20px] font-semibold text-[#b45309]">{summary?.pending_count ?? 0}</p>
        </div>
      </div>
      {error ? <p className="px-5 py-4 text-[13px] text-[#b42318]">{error}</p> : null}
      {loading ? (
        <div className="grid min-h-[160px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
      ) : list.length > 0 ? (
        <div className="px-5 pb-2 pt-1">
          <AdminTable minWidth={1220}>
            <thead>
              <tr>
                <Th className="w-10">
                  <input
                    type="checkbox"
                    aria-label="全选当前页"
                    className="h-4 w-4 accent-[#2563eb]"
                    checked={list.length > 0 && selected.size === list.length}
                    onChange={() =>
                      setSelected((prev) =>
                        prev.size === list.length ? new Set() : new Set(list.map((row) => row.order_no)),
                      )
                    }
                  />
                </Th>
                <Th>订单号</Th>
                <Th>用户</Th>
                <Th>所属代理</Th>
                <Th>套餐</Th>
                <Th>金额 / 点数</Th>
                <Th>支付渠道</Th>
                <Th>状态</Th>
                <Th>第三方交易号</Th>
                <Th>下单 / 支付时间</Th>
                <Th>操作</Th>
              </tr>
            </thead>
            <tbody>
              {list.map((row) => (
                <tr key={row.id} className="transition hover:bg-[#fafcff]">
                  <Td>
                    <input
                      type="checkbox"
                      aria-label={`选择订单 ${row.order_no}`}
                      className="h-4 w-4 accent-[#2563eb]"
                      checked={selected.has(row.order_no)}
                      onChange={() => toggleOrder(row.order_no)}
                    />
                  </Td>
                  <Td className="font-mono text-[12px]">{row.order_no}</Td>
                  <Td>
                    <strong className="block text-[13px] font-medium">{row.user_nickname || row.user_username || `用户#${row.user_id}`}</strong>
                    <small className="block text-[12px] text-[#7b8698]">{row.user_username || `ID: ${row.user_id}`}</small>
                  </Td>
                  <Td>{row.agent_name || "主站"}</Td>
                  <Td>
                    <span className="block">{row.package_name || "-"}</span>
                    <small className="block text-[12px] text-[#7b8698]">套餐 ID：{row.package_id || "-"}</small>
                  </Td>
                  <Td>
                    <strong className="block text-[13px] font-medium">¥{yuan(row.amount)}</strong>
                    <small className="block text-[12px] text-[#7b8698]">{row.points || 0} 点</small>
                  </Td>
                  <Td>{orderChannelLabel(row.channel)}</Td>
                  <Td><AdminBadge tone={orderStatusTone(row.status)}>{orderStatusLabel(row.status)}</AdminBadge></Td>
                  <Td className="font-mono text-[12px] text-[#667085]">{row.trade_no || "-"}</Td>
                  <Td className="whitespace-nowrap text-[12px] text-[#667085]">
                    <span className="block">{formatLocaleTime(row.create_time)}</span>
                    <small className="block">支付：{formatLocaleTime(row.paid_time ?? row.pay_time)}</small>
                  </Td>
                  <Td className="whitespace-nowrap">
                    <div className="flex gap-2">
                      <AdminButton size="sm" variant="ghost" onClick={() => openDetail(row)}>详情</AdminButton>
                      {canManage ? (
                        <AdminButton size="sm" onClick={() => openSupplement(row)}>补单</AdminButton>
                      ) : null}
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </AdminTable>
          <AdminPagination
            page={currentPage}
            totalPages={totalPages}
            onChange={(next) => {
              setPage(next);
              setSelected(new Set());
            }}
          />
        </div>
      ) : (
        <div className="p-5"><AdminEmpty>暂无符合条件的充值订单。</AdminEmpty></div>
      )}

      <AdminModal
        open={Boolean(detail)}
        eyebrow="ORDER DETAIL"
        title={detail ? `订单 ${detail.order_no}` : ""}
        description="虚拟点数商品不支持退款，异常订单请通过补单或调点补偿。"
        onClose={() => setDetail(null)}
        width="720px"
        footer={<AdminButton variant="ghost" onClick={() => setDetail(null)}>关闭</AdminButton>}
      >
        {detail ? (
          <div className="grid gap-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl bg-[#f8fafc] px-4 py-3">
                <p className="text-[12px] text-[#667085]">用户</p>
                <p className="mt-1 text-[13px] font-medium text-[#0f172a]">
                  {detail.user_nickname || detail.user_username || `用户#${detail.user_id}`}
                </p>
                <p className="text-[12px] text-[#98a2b3]">{detail.user_username || `ID: ${detail.user_id}`}</p>
              </div>
              <div className="rounded-xl bg-[#f8fafc] px-4 py-3">
                <p className="text-[12px] text-[#667085]">所属代理</p>
                <p className="mt-1 text-[13px] font-medium text-[#0f172a]">{detail.agent_name || "主站"}</p>
              </div>
              <div className="rounded-xl bg-[#f8fafc] px-4 py-3">
                <p className="text-[12px] text-[#667085]">套餐 / 点数</p>
                <p className="mt-1 text-[13px] font-medium text-[#0f172a]">
                  {detail.package_name || "-"} · {detail.points || 0} 点
                </p>
              </div>
              <div className="rounded-xl bg-[#f8fafc] px-4 py-3">
                <p className="text-[12px] text-[#667085]">金额</p>
                <p className="mt-1 text-[13px] font-medium text-[#0f172a]">¥{yuan(detail.amount)}</p>
              </div>
              <div className="rounded-xl bg-[#f8fafc] px-4 py-3">
                <p className="text-[12px] text-[#667085]">支付渠道 / 状态</p>
                <p className="mt-1 flex items-center gap-2 text-[13px] font-medium text-[#0f172a]">
                  {orderChannelLabel(detail.channel)}
                  <AdminBadge tone={orderStatusTone(detail.status)}>{orderStatusLabel(detail.status)}</AdminBadge>
                </p>
              </div>
              <div className="rounded-xl bg-[#f8fafc] px-4 py-3">
                <p className="text-[12px] text-[#667085]">第三方交易号</p>
                <p className="mt-1 break-all font-mono text-[12px] text-[#0f172a]">{detail.trade_no || "-"}</p>
              </div>
              <div className="rounded-xl bg-[#f8fafc] px-4 py-3">
                <p className="text-[12px] text-[#667085]">下单时间</p>
                <p className="mt-1 text-[13px] text-[#0f172a]">{formatLocaleTime(detail.create_time)}</p>
              </div>
              <div className="rounded-xl bg-[#f8fafc] px-4 py-3">
                <p className="text-[12px] text-[#667085]">支付时间</p>
                <p className="mt-1 text-[13px] text-[#0f172a]">
                  {formatLocaleTime(detail.paid_time ?? detail.pay_time)}
                </p>
              </div>
            </div>

            <div>
              <h4 className="text-[13px] font-semibold text-[#0f172a]">补单记录</h4>
              {supplementsLoading ? (
                <p className="mt-3 text-[12px] text-[#7b8698]">加载中...</p>
              ) : supplements.length > 0 ? (
                <div className="mt-3 overflow-hidden rounded-xl border border-[#eef1f6]">
                  <table className="w-full text-[12px]">
                    <thead className="bg-[#f8fafc] text-[#667085]">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium">时间</th>
                        <th className="px-3 py-2 text-left font-medium">点数</th>
                        <th className="px-3 py-2 text-left font-medium">金额</th>
                        <th className="px-3 py-2 text-left font-medium">原因</th>
                        <th className="px-3 py-2 text-left font-medium">操作人</th>
                      </tr>
                    </thead>
                    <tbody>
                      {supplements.map((item) => (
                        <tr key={item.id} className="border-t border-[#f1f5f9]">
                          <td className="whitespace-nowrap px-3 py-2 text-[#667085]">{formatLocaleTime(item.createTime)}</td>
                          <td className="px-3 py-2 font-medium text-[#15803d]">+{item.points}</td>
                          <td className="px-3 py-2">¥{(item.amountCents / 100).toFixed(2)}</td>
                          <td className="px-3 py-2 text-[#475467]">{item.reason}</td>
                          <td className="px-3 py-2 font-mono text-[#667085]">{item.adminId}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="mt-3 text-[12px] text-[#7b8698]">该订单暂无补单记录。</p>
              )}
            </div>
          </div>
        ) : null}
      </AdminModal>

      <AdminModal
        open={Boolean(supplementTarget)}
        eyebrow="ORDER SUPPLEMENT"
        title="订单补单"
        description="补单会立即为用户增加点数，并写入点水流与审计日志。虚拟点数不可退款。"
        onClose={() => setSupplementTarget(null)}
        width="520px"
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setSupplementTarget(null)}>取消</AdminButton>
            <AdminButton onClick={() => void handleSupplement()} disabled={supplementSaving}>
              {supplementSaving ? "提交中..." : "确认补单"}
            </AdminButton>
          </>
        }
      >
        {supplementTarget ? (
          <div className="grid gap-4">
            <div className="rounded-xl bg-[#f8fafc] px-4 py-3 text-[13px]">
              <p className="text-[12px] text-[#667085]">订单号</p>
              <p className="mt-1 font-mono text-[12px] text-[#0f172a]">{supplementTarget.order_no}</p>
              <p className="mt-2 text-[12px] text-[#667085]">
                用户：{supplementTarget.user_nickname || supplementTarget.user_username || `用户#${supplementTarget.user_id}`}
                （ID {supplementTarget.user_id}）
              </p>
            </div>
            <AdminField label="补单点数" hint="正整点，会立即加到用户余额">
              <input
                type="number"
                min={1}
                className={inputClass}
                value={supplementForm.points}
                onChange={(event) => setSupplementForm((current) => ({ ...current, points: event.target.value }))}
              />
            </AdminField>
            <AdminField label="补单金额（元）" hint="仅用于对账记录，不会产生真实收款">
              <input
                type="number"
                min={0}
                step="0.01"
                className={inputClass}
                value={supplementForm.amount}
                onChange={(event) => setSupplementForm((current) => ({ ...current, amount: event.target.value }))}
              />
            </AdminField>
            <AdminField label="补单原因" hint="会写入点水流备注与审计日志">
              <textarea
                className={textareaClass}
                rows={3}
                value={supplementForm.reason}
                onChange={(event) => setSupplementForm((current) => ({ ...current, reason: event.target.value }))}
                placeholder="例如：用户已支付但点数未到账，核实支付流水后补单"
              />
            </AdminField>
          </div>
        ) : null}
      </AdminModal>
    </AdminPanel>
  );
}
