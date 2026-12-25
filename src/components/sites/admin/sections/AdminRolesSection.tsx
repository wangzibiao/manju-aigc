"use client";

import { useState } from "react";
import { errorMessage } from "@/lib/api/client";
import { ADMIN_ROLES, ROLE_LABELS, type AdminRole } from "@/lib/permissions";
import {
  adminRoles,
  adminSaveRole,
  getCachedAdmin,
  type AdminRoleAccount,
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
  inputClass,
  useAdminLoad,
  useAdminToast,
} from "../ui";

function roleTone(role: AdminRole): "green" | "blue" | "orange" | "gray" {
  if (role === "super_admin") return "green";
  if (role === "operator" || role === "editor") return "blue";
  if (role === "support" || role === "finance") return "orange";
  return "gray";
}

function formatTime(value: string): string {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function AdminRolesSection() {
  const notify = useAdminToast();
  const { data, loading, error, reload } = useAdminLoad(() => adminRoles(), []);
  const [drafts, setDrafts] = useState<Record<string, AdminRole>>({});
  const [savingId, setSavingId] = useState("");
  const [newAdminId, setNewAdminId] = useState("");
  const [newUsername, setNewUsername] = useState("");
  const [newRole, setNewRole] = useState<AdminRole>("agent");
  const [creating, setCreating] = useState(false);
  const [tab, setTab] = useState<"assign" | "list">("list");
  const selfId = getCachedAdmin()?.id ?? 0;

  function roleOf(row: AdminRoleAccount): AdminRole {
    return drafts[row.admin_id] ?? row.role;
  }

  async function saveRow(row: AdminRoleAccount) {
    const adminId = Number(row.admin_id);
    if (!Number.isInteger(adminId) || adminId <= 0) {
      notify("管理员 ID 不合法", "error");
      return;
    }
    setSavingId(row.admin_id);
    try {
      await adminSaveRole({ admin_id: adminId, username: row.username, role: roleOf(row) });
      notify("角色已更新", "success");
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[row.admin_id];
        return next;
      });
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setSavingId("");
    }
  }

  async function handleCreate() {
    const adminId = Number(newAdminId);
    if (!Number.isInteger(adminId) || adminId <= 0) {
      notify("请填写正确的管理员 ID", "error");
      return;
    }
    setCreating(true);
    try {
      await adminSaveRole({ admin_id: adminId, username: newUsername.trim(), role: newRole });
      notify("管理员已授权", "success");
      setNewAdminId("");
      setNewUsername("");
      setNewRole("agent");
      reload();
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="grid gap-4">
      <AdminTabs
        tabs={[
          { key: "list", label: "已建档管理员", badge: data?.length },
          { key: "assign", label: "角色授权" },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "assign" ? (
      <AdminPanel
        title="管理员角色授权"
        description="源站仍是身份源，这里只维护本地可见范围与接口权限；超级管理员角色由源站决定。"
        actions={<AdminButton size="sm" variant="ghost" onClick={reload}>刷新</AdminButton>}
      >
        <div className="flex flex-wrap items-end gap-3">
          <AdminField label="管理员 ID" required className="w-full sm:w-[200px]">
            <input
              className={inputClass}
              placeholder="源站管理员 ID"
              value={newAdminId}
              onChange={(event) => setNewAdminId(event.target.value.replace(/[^\d]/g, ""))}
            />
          </AdminField>
          <AdminField
            label={
              <span>
                用户名
                <span className="ml-1.5 text-[11.5px] font-normal text-[#98a2b3]">可选，仅本地展示</span>
              </span>
            }
            className="w-full sm:w-[260px]"
          >
            <input
              className={inputClass}
              placeholder="管理员用户名"
              value={newUsername}
              onChange={(event) => setNewUsername(event.target.value)}
            />
          </AdminField>
          <AdminField label="角色" className="w-full sm:w-[160px]">
            <select className={inputClass} value={newRole} onChange={(event) => setNewRole(event.target.value as AdminRole)}>
              {ADMIN_ROLES.map((role) => (
                <option key={role} value={role}>{ROLE_LABELS[role]}</option>
              ))}
            </select>
          </AdminField>
          <AdminButton className="w-full sm:w-auto" onClick={() => void handleCreate()} disabled={creating}>
            {creating ? "保存中..." : "授权管理员"}
          </AdminButton>
        </div>
      </AdminPanel>
      ) : (
      <AdminPanel
        title="已建档管理员"
        description="未建档的源站管理员首次登录后默认按「代理」处理，可在这里调整。"
        actions={data ? <AdminBadge tone="gray">共 {data.length} 位</AdminBadge> : undefined}
        bodyClassName="p-0"
      >
        {error ? <p className="px-5 py-4 text-[13px] text-[#b42318]">{error}</p> : null}
        {loading ? (
          <div className="grid min-h-[160px] place-items-center text-[13px] text-[#7b8698]">加载中...</div>
        ) : data && data.length > 0 ? (
          <div className="px-5 pb-3 pt-2">
            <AdminTable minWidth={760}>
              <thead>
                <tr>
                  <Th className="w-[200px]">管理员 ID</Th>
                  <Th>用户名</Th>
                  <Th className="w-[140px]">当前角色</Th>
                  <Th className="w-[200px]">调整角色</Th>
                  <Th className="w-[190px]">更新时间</Th>
                  <Th className="w-[100px] text-right">操作</Th>
                </tr>
              </thead>
              <tbody>
                {data.map((row) => {
                  const isSelf = Number(row.admin_id) === selfId;
                  const dirty = Boolean(drafts[row.admin_id]) && drafts[row.admin_id] !== row.role;
                  return (
                    <tr key={row.admin_id} className="transition hover:bg-[#fafcff]">
                      <Td className="font-mono text-[12px]">{row.admin_id}</Td>
                      <Td>{row.username || "-"}</Td>
                      <Td><AdminBadge tone={roleTone(row.role)}>{ROLE_LABELS[row.role]}</AdminBadge></Td>
                      <Td>
                        <select
                          className={`${inputClass} h-9 w-[168px]`}
                          value={roleOf(row)}
                          disabled={isSelf}
                          onChange={(event) =>
                            setDrafts((prev) => ({ ...prev, [row.admin_id]: event.target.value as AdminRole }))
                          }
                        >
                          {ADMIN_ROLES.map((role) => (
                            <option key={role} value={role}>{ROLE_LABELS[role]}</option>
                          ))}
                        </select>
                      </Td>
                      <Td className="whitespace-nowrap text-[12px] text-[#667085]">{formatTime(row.update_time)}</Td>
                      <Td className="text-right">
                        {isSelf ? (
                          <span className="text-[12px] text-[#98a2b3]">当前账号</span>
                        ) : (
                          <AdminButton
                            size="sm"
                            variant={dirty ? "primary" : "ghost"}
                            className="min-w-[64px]"
                            disabled={!dirty || savingId === row.admin_id}
                            onClick={() => void saveRow(row)}
                          >
                            {savingId === row.admin_id ? "保存中..." : "保存"}
                          </AdminButton>
                        )}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </AdminTable>
          </div>
        ) : (
          <div className="p-5"><AdminEmpty>暂无本地管理员记录，登录一次后会自动建档。</AdminEmpty></div>
        )}
      </AdminPanel>
      )}
    </div>
  );
}
