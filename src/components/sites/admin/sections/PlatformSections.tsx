"use client";

import { useState } from "react";

import { vendorLabelForProvider } from "@/lib/provider-labels";
import {
  adminCreateApiClient,
  adminCreateTenantDomain,
  adminCreateTheme,
  adminCreateWebhook,
  adminDeleteApiClient,
  adminDeleteTenantDomain,
  adminDeleteTheme,
  adminDeleteWebhook,
  adminOpenApiClients,
  adminOpenApiLogs,
  adminPublishTheme,
  adminRollbackTheme,
  adminTenantDomains,
  adminThemes,
  adminUpdateApiClient,
  adminUpdateTenantDomain,
  adminUpdateTheme,
  adminUpdateWebhook,
  adminWebhooks,
  type AdminApiClient,
  type AdminOpenApiLogPage,
  type AdminTenantDomain,
  type AdminThemeInput,
  type AdminThemeVersion,
  type AdminWebhookEndpoint,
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
  AdminTabs,
  Td,
  Th,
  inputClass,
  useAdminLoad,
  useAdminToast,
  confirmAction,
} from "../ui";

function formatTime(value: string): string {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("zh-CN", { hour12: false });
}

const THEME_STATUS: Record<string, { label: string; tone: "blue" | "green" | "gray" | "orange" }> = {
  draft: { label: "草稿", tone: "gray" },
  published: { label: "已发布", tone: "green" },
  superseded: { label: "已被替代", tone: "blue" },
  rolled_back: { label: "已回滚", tone: "orange" },
};

const EMPTY_THEME: AdminThemeInput = {
  name: "",
  note: "",
  rolloutPercent: 100,
  targetAgentIds: [],
  tokens: {
    primaryColor: "#2563eb",
    secondaryColor: "#067647",
    gradientStart: "#1e3a8a",
    gradientEnd: "#7c3aed",
    pageBg: "#ffffff",
    radius: "12px",
  },
};

export function ThemesSection() {
  const notify = useAdminToast();
  const { data, error, loading, reload } = useAdminLoad(() => adminThemes(), []);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<AdminThemeVersion | null>(null);
  const [form, setForm] = useState<AdminThemeInput>(EMPTY_THEME);
  const [agentsText, setAgentsText] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState(0);

  const items = data?.items ?? [];

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_THEME);
    setAgentsText("");
    setOpen(true);
  };

  const openEdit = (item: AdminThemeVersion) => {
    setEditing(item);
    setForm({
      name: item.name,
      note: item.note,
      rolloutPercent: item.rolloutPercent,
      targetAgentIds: item.targetAgentIds,
      tokens: item.tokens,
    });
    setAgentsText(item.targetAgentIds.join(","));
    setOpen(true);
  };

  const save = async () => {
    if (!form.name.trim()) {
      notify("请填写版本名称", "error");
      return;
    }
    const targetAgentIds = agentsText
      .split(/[,，\s]+/)
      .map((item) => item.trim())
      .filter((item) => /^\d+$/.test(item) && item !== "0");
    const payload: AdminThemeInput = { ...form, targetAgentIds };
    setSaving(true);
    try {
      if (editing) {
        await adminUpdateTheme(editing.id, payload);
        notify("主题草稿已更新", "success");
      } else {
        await adminCreateTheme(payload);
        notify("主题版本已创建", "success");
      }
      setOpen(false);
      reload();
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "保存失败", "error");
    } finally {
      setSaving(false);
    }
  };

  const publish = async (item: AdminThemeVersion) => {
    if (!confirmAction(`确认发布「${item.name}」？发布后旧版本将自动下线。`)) return;
    setBusyId(item.id);
    try {
      await adminPublishTheme(item.id);
      if (typeof window !== "undefined") window.dispatchEvent(new Event("site-theme-updated"));
      notify("已发布", "success");
      reload();
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "发布失败", "error");
    } finally {
      setBusyId(0);
    }
  };

  const rollback = async (item: AdminThemeVersion) => {
    if (!confirmAction(`确认回滚到「${item.name}」？当前发布版本将标记为已回滚。`)) return;
    setBusyId(item.id);
    try {
      await adminRollbackTheme(item.id);
      if (typeof window !== "undefined") window.dispatchEvent(new Event("site-theme-updated"));
      notify("已回滚", "success");
      reload();
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "回滚失败", "error");
    } finally {
      setBusyId(0);
    }
  };

  const remove = async (item: AdminThemeVersion) => {
    if (!confirmAction(`删除草稿「${item.name}」？`)) return;
    setBusyId(item.id);
    try {
      await adminDeleteTheme(item.id);
      notify("已删除", "success");
      reload();
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "删除失败", "error");
    } finally {
      setBusyId(0);
    }
  };

  return (
    <AdminPanel
      title="主题灰度与回滚"
      description="主题版本发布后按访客稳定分桶灰度；可指定代理白名单。前台通过 /api/theme 读取生效令牌，回滚立即恢复上一版本。"
      actions={<AdminButton size="sm" onClick={openCreate}>新建版本</AdminButton>}
    >
      {error ? <p className="mb-3 text-[13px] text-[#b42318]">{error}</p> : null}
      {loading && !data ? (
        <AdminEmpty>加载中...</AdminEmpty>
      ) : items.length === 0 ? (
        <AdminEmpty>还没有主题版本，先创建一个草稿并填写品牌色。</AdminEmpty>
      ) : (
        <AdminTable minWidth={900}>
          <thead>
            <tr>
              <Th>版本</Th>
              <Th>名称</Th>
              <Th>状态</Th>
              <Th>灰度</Th>
              <Th>色板</Th>
              <Th>发布时间</Th>
              <Th className="text-right">操作</Th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const status = THEME_STATUS[item.status] ?? { label: item.status, tone: "gray" as const };
              return (
                <tr key={item.id}>
                  <Td>v{item.version}</Td>
                  <Td>
                    <div className="font-medium text-[#0f172a]">{item.name}</div>
                    {item.note ? <div className="mt-0.5 text-[11px] text-[#98a2b3]">{item.note}</div> : null}
                  </Td>
                  <Td><AdminBadge tone={status.tone}>{status.label}</AdminBadge></Td>
                  <Td>
                    {item.rolloutPercent}%
                    {item.targetAgentIds.length ? (
                      <div className="mt-0.5 text-[11px] text-[#98a2b3]">代理 {item.targetAgentIds.join(",")}</div>
                    ) : null}
                  </Td>
                  <Td>
                    <div className="flex items-center gap-1">
                      {[item.tokens.primaryColor, item.tokens.secondaryColor, item.tokens.gradientStart, item.tokens.gradientEnd].map(
                        (color, index) => (
                          <span
                            key={`${item.id}-${index}`}
                            className="h-4 w-4 rounded border border-black/10"
                            style={{ backgroundColor: color }}
                          />
                        ),
                      )}
                    </div>
                  </Td>
                  <Td>{formatTime(item.publishedAt)}</Td>
                  <Td className="text-right">
                    <div className="flex flex-wrap justify-end gap-1">
                      {item.status === "draft" ? (
                        <>
                          <AdminButton size="sm" variant="ghost" onClick={() => openEdit(item)}>编辑</AdminButton>
                          <AdminButton size="sm" disabled={busyId === item.id} onClick={() => publish(item)}>发布</AdminButton>
                          <AdminButton size="sm" variant="danger" disabled={busyId === item.id} onClick={() => remove(item)}>删除</AdminButton>
                        </>
                      ) : null}
                      {item.status !== "published" && item.status !== "draft" ? (
                        <AdminButton size="sm" variant="ghost" disabled={busyId === item.id} onClick={() => rollback(item)}>回滚到此版本</AdminButton>
                      ) : null}
                      {item.status === "published" ? <AdminBadge tone="green">当前生效</AdminBadge> : null}
                    </div>
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </AdminTable>
      )}

      <AdminModal
        open={open}
        title={editing ? `编辑主题 v${editing.version}` : "新建主题版本"}
        description="颜色使用 6 位十六进制；灰度比例 1-100，100 表示全量。"
        onClose={() => setOpen(false)}
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setOpen(false)}>取消</AdminButton>
            <AdminButton disabled={saving} onClick={save}>{saving ? "保存中..." : "保存草稿"}</AdminButton>
          </>
        }
      >
        <div className="grid gap-4">
          <AdminField label="版本名称" required>
            <input className={inputClass} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="如：双十一深色主题" />
          </AdminField>
          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField label="灰度比例（%）">
              <input
                type="number"
                min={1}
                max={100}
                className={inputClass}
                value={form.rolloutPercent}
                onChange={(event) => setForm({ ...form, rolloutPercent: Number(event.target.value) })}
              />
            </AdminField>
            <AdminField label="代理白名单" hint="留空表示全部；多个代理 ID 用逗号分隔">
              <input className={inputClass} value={agentsText} onChange={(event) => setAgentsText(event.target.value)} placeholder="如：12,34" />
            </AdminField>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                ["primaryColor", "主色"],
                ["secondaryColor", "辅助色"],
                ["gradientStart", "渐变起始"],
                ["gradientEnd", "渐变结束"],
                ["pageBg", "页面底色"],
              ] as const
            ).map(([key, label]) => (
              <AdminField key={key} label={label}>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    className="h-9 w-12 cursor-pointer rounded border border-[#d3dbe7] bg-white p-1"
                    value={form.tokens[key]}
                    onChange={(event) =>
                      setForm({ ...form, tokens: { ...form.tokens, [key]: event.target.value } })
                    }
                  />
                  <input
                    className={inputClass}
                    value={form.tokens[key]}
                    onChange={(event) =>
                      setForm({ ...form, tokens: { ...form.tokens, [key]: event.target.value } })
                    }
                  />
                </div>
              </AdminField>
            ))}
            <AdminField label="圆角">
              <input
                className={inputClass}
                value={form.tokens.radius}
                onChange={(event) => setForm({ ...form, tokens: { ...form.tokens, radius: event.target.value } })}
                placeholder="12px"
              />
            </AdminField>
          </div>
          <AdminField label="备注">
            <textarea className={`${inputClass} min-h-[72px]`} value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} />
          </AdminField>
          <div className="rounded-lg border border-[#eef1f6] bg-[#fbfcfe] p-4">
            <p className="mb-2 text-[12px] text-[#667085]">效果预览</p>
            <div
              className="flex items-center justify-between px-4 py-3 text-white"
              style={{
                background: `linear-gradient(135deg, ${form.tokens.gradientStart}, ${form.tokens.gradientEnd})`,
                borderRadius: form.tokens.radius,
              }}
            >
              <b style={{ color: "#fff" }}>{form.name || "品牌标题"}</b>
              <span
                className="px-3 py-1 text-[12px] font-medium"
                style={{ backgroundColor: form.tokens.primaryColor, borderRadius: form.tokens.radius, color: "#fff" }}
              >
                主按钮
              </span>
            </div>
          </div>
        </div>
      </AdminModal>
    </AdminPanel>
  );
}

const EMPTY_DOMAIN = {
  host: "",
  agentId: "0",
  brandName: "",
  browserTitle: "",
  logoUrl: "",
  status: 1,
  verified: false,
  isPrimary: false,
  remark: "",
};

export function TenantDomainsSection() {
  const notify = useAdminToast();
  const { data, error, loading, reload } = useAdminLoad(() => adminTenantDomains(), []);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<AdminTenantDomain | null>(null);
  const [form, setForm] = useState(EMPTY_DOMAIN);
  const [saving, setSaving] = useState(false);

  const items = data?.items ?? [];

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_DOMAIN);
    setOpen(true);
  };

  const openEdit = (item: AdminTenantDomain) => {
    setEditing(item);
    setForm({
      host: item.host,
      agentId: item.agentId,
      brandName: item.brandName,
      browserTitle: item.browserTitle,
      logoUrl: item.logoUrl,
      status: item.status,
      verified: item.verified,
      isPrimary: item.isPrimary,
      remark: item.remark,
    });
    setOpen(true);
  };

  const save = async () => {
    if (!form.host.trim()) {
      notify("请填写域名", "error");
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        await adminUpdateTenantDomain(editing.id, form);
        notify("域名已更新", "success");
      } else {
        await adminCreateTenantDomain(form);
        notify("域名已绑定", "success");
      }
      setOpen(false);
      reload();
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "保存失败", "error");
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (item: AdminTenantDomain) => {
    try {
      await adminUpdateTenantDomain(item.id, { status: item.status === 1 ? 0 : 1 });
      notify(item.status === 1 ? "已停用" : "已启用", "success");
      reload();
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "操作失败", "error");
    }
  };

  const remove = async (item: AdminTenantDomain) => {
    if (!confirmAction(`删除域名「${item.host}」？`)) return;
    try {
      await adminDeleteTenantDomain(item.id);
      notify("已删除", "success");
      reload();
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "删除失败", "error");
    }
  };

  return (
    <AdminPanel
      title="租户域名与品牌"
      description="域名绑定代理后，前台通过 /api/tenant/resolve 按 Host 返回品牌；后台数据按代理隔离。未匹配域名的访问回退默认站点。"
      actions={<AdminButton size="sm" onClick={openCreate}>绑定域名</AdminButton>}
    >
      {error ? <p className="mb-3 text-[13px] text-[#b42318]">{error}</p> : null}
      {loading && !data ? (
        <AdminEmpty>加载中...</AdminEmpty>
      ) : items.length === 0 ? (
        <AdminEmpty>还没有绑定域名。</AdminEmpty>
      ) : (
        <AdminTable minWidth={860}>
          <thead>
            <tr>
              <Th>域名</Th>
              <Th>品牌</Th>
              <Th>代理</Th>
              <Th>主域名</Th>
              <Th>状态</Th>
              <Th>更新时间</Th>
              <Th className="text-right">操作</Th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <Td>
                  <div className="font-medium text-[#0f172a]">{item.host}</div>
                  {item.remark ? <div className="mt-0.5 text-[11px] text-[#98a2b3]">{item.remark}</div> : null}
                </Td>
                <Td>
                  <div>{item.brandName || "-"}</div>
                  <div className="mt-0.5 text-[11px] text-[#98a2b3]">{item.browserTitle || "-"}</div>
                </Td>
                <Td>{item.agentId === "0" ? "平台" : `#${item.agentId}`}</Td>
                <Td>{item.isPrimary ? <AdminBadge tone="blue">主域名</AdminBadge> : "-"}</Td>
                <Td>
                  <div className="flex gap-1">
                    <AdminBadge tone={item.status === 1 ? "green" : "gray"}>{item.status === 1 ? "启用" : "停用"}</AdminBadge>
                    <AdminBadge tone={item.verified ? "blue" : "orange"}>{item.verified ? "已验证" : "待验证"}</AdminBadge>
                  </div>
                </Td>
                <Td>{formatTime(item.updateTime)}</Td>
                <Td className="text-right">
                  <div className="flex flex-wrap justify-end gap-1">
                    <AdminButton size="sm" variant="ghost" onClick={() => openEdit(item)}>编辑</AdminButton>
                    <AdminButton size="sm" variant="ghost" onClick={() => toggleStatus(item)}>{item.status === 1 ? "停用" : "启用"}</AdminButton>
                    <AdminButton size="sm" variant="danger" onClick={() => remove(item)}>删除</AdminButton>
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </AdminTable>
      )}

      <AdminModal
        open={open}
        title={editing ? "编辑租户域名" : "绑定租户域名"}
        description="域名仅支持小写字母、数字与连字符；保存后请到 DNS 服务商将域名解析到平台入口。"
        onClose={() => setOpen(false)}
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setOpen(false)}>取消</AdminButton>
            <AdminButton disabled={saving} onClick={save}>{saving ? "保存中..." : "保存"}</AdminButton>
          </>
        }
      >
        <div className="grid gap-4">
          <AdminField label="域名" required hint="例如 shop.example.com，无需带 http://">
            <input className={inputClass} value={form.host} onChange={(event) => setForm({ ...form, host: event.target.value })} />
          </AdminField>
          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField label="代理 ID" hint="0 表示平台自营">
              <input className={inputClass} value={form.agentId} onChange={(event) => setForm({ ...form, agentId: event.target.value })} />
            </AdminField>
            <AdminField label="品牌名称">
              <input className={inputClass} value={form.brandName} onChange={(event) => setForm({ ...form, brandName: event.target.value })} />
            </AdminField>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField label="浏览器标题">
              <input className={inputClass} value={form.browserTitle} onChange={(event) => setForm({ ...form, browserTitle: event.target.value })} />
            </AdminField>
            <AdminField label="Logo 地址">
              <input className={inputClass} value={form.logoUrl} onChange={(event) => setForm({ ...form, logoUrl: event.target.value })} />
            </AdminField>
          </div>
          <div className="flex flex-wrap gap-5 rounded-lg bg-[#fbfcfe] px-4 py-3">
            <label className="flex items-center gap-2 text-[13px] text-[#374151]">
              <input type="checkbox" checked={form.status === 1} onChange={(event) => setForm({ ...form, status: event.target.checked ? 1 : 0 })} />
              启用
            </label>
            <label className="flex items-center gap-2 text-[13px] text-[#374151]">
              <input type="checkbox" checked={form.verified} onChange={(event) => setForm({ ...form, verified: event.target.checked })} />
              已验证
            </label>
            <label className="flex items-center gap-2 text-[13px] text-[#374151]">
              <input type="checkbox" checked={form.isPrimary} onChange={(event) => setForm({ ...form, isPrimary: event.target.checked })} />
              设为该代理主域名
            </label>
          </div>
          <AdminField label="备注">
            <textarea className={`${inputClass} min-h-[72px]`} value={form.remark} onChange={(event) => setForm({ ...form, remark: event.target.value })} />
          </AdminField>
        </div>
      </AdminModal>
    </AdminPanel>
  );
}

type OpenApiTab = "clients" | "webhooks" | "logs";

const OPEN_API_TABS: { key: OpenApiTab; label: string }[] = [
  { key: "clients", label: "API 客户端" },
  { key: "webhooks", label: "Webhook" },
  { key: "logs", label: "调用日志" },
];

const SCOPE_LABELS: Record<string, string> = {
  "events:read": "读取行为事件",
  "projects:read": "读取项目数据",
  "tasks:read": "读取源站任务",
  "orders:read": "读取源站订单",
  "runs:read": "查询运行状态",
  "runs:write": "创建运行",
  "deliverables:read": "读取成品",
  "deliverables:export": "导出成品包",
  "ai:invoke": "调用 AI 生成接口",
};

const OWNER_SCOPES = [
  "runs:read",
  "runs:write",
  "deliverables:read",
  "deliverables:export",
  "ai:invoke",
];

const WEBHOOK_LABELS: Record<string, string> = {
  "project.created": "项目创建",
  "work.shared": "作品分享",
  "submission.created": "案例投稿",
  "order.paid": "订单支付",
};

const WEBHOOK_SECRET_MIN = 16;

function randomWebhookSecret(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return `whsec_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export function OpenApiSection() {
  const notify = useAdminToast();
  const [tab, setTab] = useState<OpenApiTab>("clients");

  return (
    <div className="grid gap-4">
      <AdminTabs tabs={OPEN_API_TABS} value={tab} onChange={setTab} />
      <AdminPanel
        title="开放平台"
        description="API Key 仅创建时展示一次；请求按客户端限流并记录调用日志。runs / deliverables 接口必须绑定用户账号，按该账号归属与计费。Webhook 必须配置签名密钥（至少 16 位），使用 HMAC-SHA256 签名，失败自动重试一次。"
      >
        {tab === "clients" ? <ApiClientsPanel notify={notify} /> : null}
        {tab === "webhooks" ? <WebhooksPanel notify={notify} /> : null}
        {tab === "logs" ? <OpenApiLogsPanel /> : null}
      </AdminPanel>
    </div>
  );
}

function ApiClientsPanel({ notify }: { notify: (message: string, tone?: "info" | "success" | "error") => void }) {
  const { data, error, loading, reload } = useAdminLoad(() => adminOpenApiClients(), []);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", ownerUserId: "", scopes: [] as string[], rateLimitPerMin: 60, remark: "" });
  const [secret, setSecret] = useState("");
  const [saving, setSaving] = useState(false);

  const items = data?.items ?? [];
  const scopes = data?.scopes ?? [];

  const create = async () => {
    if (!form.name.trim()) {
      notify("请填写客户端名称", "error");
      return;
    }
    if (!form.scopes.length) {
      notify("至少选择一个权限范围", "error");
      return;
    }
    const ownerText = form.ownerUserId.trim();
    let userId: number | null = null;
    if (ownerText) {
      const parsed = Number(ownerText);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        notify("绑定用户 ID 必须是正整数", "error");
        return;
      }
      userId = parsed;
    }
    if (form.scopes.some((scope) => OWNER_SCOPES.includes(scope)) && !userId) {
      notify("runs / deliverables / ai:invoke 权限必须绑定用户 ID", "error");
      return;
    }
    setSaving(true);
    try {
      const result = await adminCreateApiClient({
        name: form.name,
        userId,
        scopes: form.scopes,
        rateLimitPerMin: form.rateLimitPerMin,
        remark: form.remark,
      });
      setSecret(result.secret);
      setOpen(false);
      setForm({ name: "", ownerUserId: "", scopes: [], rateLimitPerMin: 60, remark: "" });
      notify("客户端已创建", "success");
      reload();
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "创建失败", "error");
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (item: AdminApiClient) => {
    try {
      await adminUpdateApiClient(item.id, { status: item.status === "active" ? "disabled" : "active" });
      notify(item.status === "active" ? "已停用" : "已启用", "success");
      reload();
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "操作失败", "error");
    }
  };

  const remove = async (item: AdminApiClient) => {
    if (!confirmAction(`删除客户端「${item.name}」？删除后该 Key 立即失效。`)) return;
    try {
      await adminDeleteApiClient(item.id);
      notify("已删除", "success");
      reload();
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "删除失败", "error");
    }
  };

  const copySecret = async () => {
    try {
      await navigator.clipboard.writeText(secret);
      notify("已复制", "success");
    } catch {
      notify("复制失败，请手动选择复制", "error");
    }
  };

  return (
    <div className="grid gap-3">
      {secret ? (
        <div className="rounded-lg border border-[#fffaeb] bg-[#fffaeb] px-4 py-3">
          <p className="text-[12px] text-[#b45309]">密钥仅展示一次，请立即保存。</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="break-all rounded bg-white px-2 py-1 text-[12px] text-[#0f172a]">{secret}</code>
            <AdminButton size="sm" variant="ghost" onClick={copySecret}>复制</AdminButton>
            <AdminButton size="sm" variant="text" onClick={() => setSecret("")}>我已保存</AdminButton>
          </div>
        </div>
      ) : null}
      {error ? <p className="text-[13px] text-[#b42318]">{error}</p> : null}
      <div className="flex justify-end">
        <AdminButton size="sm" onClick={() => setOpen(true)}>新建客户端</AdminButton>
      </div>
      {loading && !data ? (
        <AdminEmpty>加载中...</AdminEmpty>
      ) : items.length === 0 ? (
        <AdminEmpty>还没有开放 API 客户端。</AdminEmpty>
      ) : (
        <AdminTable minWidth={960}>
          <thead>
            <tr>
              <Th>名称</Th>
              <Th>绑定账号</Th>
              <Th>Key 前缀</Th>
              <Th>权限</Th>
              <Th>限流</Th>
              <Th>调用次数</Th>
              <Th>状态</Th>
              <Th className="text-right">操作</Th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <Td>
                  <div className="font-medium text-[#0f172a]">{item.name}</div>
                  {item.remark ? <div className="mt-0.5 text-[11px] text-[#98a2b3]">{item.remark}</div> : null}
                </Td>
                <Td>
                  {item.userId ? (
                    <span className="text-[12px] text-[#374151]">
                      {item.ownerNickname || item.ownerUsername || "用户"}（#{item.userId}）
                    </span>
                  ) : (
                    <AdminBadge tone="gray">未绑定</AdminBadge>
                  )}
                </Td>
                <Td><code className="text-[12px]">{item.keyPrefix}…</code></Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    {item.scopes.map((scope) => (
                      <AdminBadge key={scope} tone="blue">{SCOPE_LABELS[scope] ?? scope}</AdminBadge>
                    ))}
                  </div>
                </Td>
                <Td>{item.rateLimitPerMin}/分钟</Td>
                <Td>{item.requestCount}</Td>
                <Td><AdminBadge tone={item.status === "active" ? "green" : "gray"}>{item.status === "active" ? "启用" : "停用"}</AdminBadge></Td>
                <Td className="text-right">
                  <div className="flex flex-wrap justify-end gap-1">
                    <AdminButton size="sm" variant="ghost" onClick={() => toggle(item)}>{item.status === "active" ? "停用" : "启用"}</AdminButton>
                    <AdminButton size="sm" variant="danger" onClick={() => remove(item)}>删除</AdminButton>
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </AdminTable>
      )}

      <AdminModal
        open={open}
        title="新建 API 客户端"
        description="创建后会返回一次性密钥；服务端调用需带 Authorization: Bearer <key>。使用 runs / deliverables 接口时需填写绑定用户 ID。"
        onClose={() => setOpen(false)}
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setOpen(false)}>取消</AdminButton>
            <AdminButton disabled={saving} onClick={create}>{saving ? "创建中..." : "创建"}</AdminButton>
          </>
        }
      >
        <div className="grid gap-4">
          <AdminField label="名称" required>
            <input className={inputClass} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
          </AdminField>
          <AdminField label="绑定用户 ID" hint="runs / deliverables 接口按该用户的归属、点数与成品数据访问；不授予这些权限时可留空。">
            <input
              type="number"
              min={1}
              className={inputClass}
              placeholder="例如 8"
              value={form.ownerUserId}
              onChange={(event) => setForm({ ...form, ownerUserId: event.target.value })}
            />
          </AdminField>
          <AdminField label="权限范围" required>
            <div className="grid gap-2 sm:grid-cols-2">
              {scopes.map((scope) => (
                <label key={scope} className="flex items-center gap-2 rounded-lg border border-[#eef1f6] px-3 py-2 text-[13px] text-[#374151]">
                  <input
                    type="checkbox"
                    checked={form.scopes.includes(scope)}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        scopes: event.target.checked
                          ? [...form.scopes, scope]
                          : form.scopes.filter((item) => item !== scope),
                      })
                    }
                  />
                  <span>{SCOPE_LABELS[scope] ?? scope}</span>
                </label>
              ))}
            </div>
          </AdminField>
          <AdminField label="限流（次/分钟）">
            <input
              type="number"
              min={1}
              max={600}
              className={inputClass}
              value={form.rateLimitPerMin}
              onChange={(event) => setForm({ ...form, rateLimitPerMin: Number(event.target.value) })}
            />
          </AdminField>
          <AdminField label="备注">
            <textarea className={`${inputClass} min-h-[72px]`} value={form.remark} onChange={(event) => setForm({ ...form, remark: event.target.value })} />
          </AdminField>
        </div>
      </AdminModal>
    </div>
  );
}

function WebhooksPanel({ notify }: { notify: (message: string, tone?: "info" | "success" | "error") => void }) {
  const { data, error, loading, reload } = useAdminLoad(() => adminWebhooks(), []);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", url: "", secret: "", events: [] as string[] });
  const [saving, setSaving] = useState(false);
  const [secretTarget, setSecretTarget] = useState<AdminWebhookEndpoint | null>(null);
  const [secretValue, setSecretValue] = useState("");
  const [savingSecret, setSavingSecret] = useState(false);

  const items = data?.items ?? [];
  const events = data?.events ?? [];

  const create = async () => {
    if (!form.url.trim()) {
      notify("请填写 Webhook 地址", "error");
      return;
    }
    if (form.secret.trim().length < WEBHOOK_SECRET_MIN) {
      notify(`签名密钥至少 ${WEBHOOK_SECRET_MIN} 位`, "error");
      return;
    }
    if (!form.events.length) {
      notify("至少订阅一个事件", "error");
      return;
    }
    setSaving(true);
    try {
      await adminCreateWebhook(form);
      setOpen(false);
      setForm({ name: "", url: "", secret: "", events: [] });
      notify("Webhook 已创建", "success");
      reload();
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "创建失败", "error");
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (item: AdminWebhookEndpoint) => {
    try {
      await adminUpdateWebhook(item.id, { status: item.status === "active" ? "disabled" : "active" });
      notify(item.status === "active" ? "已停用" : "已启用", "success");
      reload();
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "操作失败", "error");
    }
  };

  const remove = async (item: AdminWebhookEndpoint) => {
    if (!confirmAction(`删除 Webhook「${item.name}」？`)) return;
    try {
      await adminDeleteWebhook(item.id);
      notify("已删除", "success");
      reload();
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "删除失败", "error");
    }
  };

  const saveSecret = async () => {
    if (!secretTarget) return;
    if (secretValue.trim().length < WEBHOOK_SECRET_MIN) {
      notify(`签名密钥至少 ${WEBHOOK_SECRET_MIN} 位`, "error");
      return;
    }
    setSavingSecret(true);
    try {
      await adminUpdateWebhook(secretTarget.id, { secret: secretValue.trim() });
      notify("签名密钥已更新，请同步通知接收方", "success");
      setSecretTarget(null);
      setSecretValue("");
      reload();
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "更新密钥失败", "error");
    } finally {
      setSavingSecret(false);
    }
  };

  return (
    <div className="grid gap-3">
      {error ? <p className="text-[13px] text-[#b42318]">{error}</p> : null}
      <div className="flex justify-end">
        <AdminButton size="sm" onClick={() => setOpen(true)}>新建 Webhook</AdminButton>
      </div>
      {loading && !data ? (
        <AdminEmpty>加载中...</AdminEmpty>
      ) : items.length === 0 ? (
        <AdminEmpty>还没有 Webhook 订阅。</AdminEmpty>
      ) : (
        <AdminTable minWidth={860}>
          <thead>
            <tr>
              <Th>名称</Th>
              <Th>地址</Th>
              <Th>订阅事件</Th>
              <Th>密钥</Th>
              <Th>最近投递</Th>
              <Th>状态</Th>
              <Th className="text-right">操作</Th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <Td className="font-medium text-[#0f172a]">{item.name}</Td>
                <Td><span className="break-all text-[12px]">{item.url}</span></Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    {item.events.map((event) => (
                      <AdminBadge key={event} tone="blue">{WEBHOOK_LABELS[event] ?? event}</AdminBadge>
                    ))}
                  </div>
                </Td>
                <Td>
                  <AdminBadge tone={item.hasSecret ? "green" : "red"}>
                    {item.hasSecret ? "已配置" : "未配置"}
                  </AdminBadge>
                </Td>
                <Td>
                  <div>
                    <AdminBadge tone={item.lastStatus === "success" ? "green" : item.lastStatus === "failed" ? "red" : "gray"}>
                      {item.lastStatus === "idle" ? "未投递" : item.lastStatus}
                    </AdminBadge>
                  </div>
                  <div className="mt-1 text-[11px] text-[#98a2b3]">
                    {formatTime(item.lastTriggeredAt)}
                    {item.failureCount > 0 ? ` · 连续失败 ${item.failureCount} 次` : ""}
                  </div>
                </Td>
                <Td><AdminBadge tone={item.status === "active" ? "green" : "gray"}>{item.status === "active" ? "启用" : "停用"}</AdminBadge></Td>
                <Td className="text-right">
                  <div className="flex flex-wrap justify-end gap-1">
                    <AdminButton size="sm" variant="text" onClick={() => { setSecretTarget(item); setSecretValue(""); }}>
                      设置密钥
                    </AdminButton>
                    <AdminButton size="sm" variant="ghost" onClick={() => toggle(item)}>{item.status === "active" ? "停用" : "启用"}</AdminButton>
                    <AdminButton size="sm" variant="danger" onClick={() => remove(item)}>删除</AdminButton>
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </AdminTable>
      )}

      <AdminModal
        open={open}
        title="新建 Webhook"
        description="请求头 X-Manju-Signature = sha256=HMAC(secret, body)。"
        onClose={() => setOpen(false)}
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setOpen(false)}>取消</AdminButton>
            <AdminButton disabled={saving} onClick={create}>{saving ? "创建中..." : "创建"}</AdminButton>
          </>
        }
      >
        <div className="grid gap-4">
          <AdminField label="名称" required>
            <input className={inputClass} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
          </AdminField>
          <AdminField label="回调地址" required hint="支持 http/https，6 秒超时，失败重试 1 次">
            <input className={inputClass} value={form.url} onChange={(event) => setForm({ ...form, url: event.target.value })} placeholder="https://example.com/webhooks/manju" />
          </AdminField>
          <AdminField label="签名密钥" required hint={`至少 ${WEBHOOK_SECRET_MIN} 位，接收方用它校验 X-Manju-Signature`}>
            <div className="flex gap-2">
              <input
                className={inputClass}
                value={form.secret}
                onChange={(event) => setForm({ ...form, secret: event.target.value })}
                placeholder="whsec_..."
              />
              <AdminButton size="sm" variant="ghost" onClick={() => setForm({ ...form, secret: randomWebhookSecret() })}>
                生成
              </AdminButton>
            </div>
          </AdminField>
          <AdminField label="订阅事件" required>
            <div className="grid gap-2 sm:grid-cols-2">
              {events.map((event) => (
                <label key={event} className="flex items-center gap-2 rounded-lg border border-[#eef1f6] px-3 py-2 text-[13px] text-[#374151]">
                  <input
                    type="checkbox"
                    checked={form.events.includes(event)}
                    onChange={(toggleEvent) =>
                      setForm({
                        ...form,
                        events: toggleEvent.target.checked
                          ? [...form.events, event]
                          : form.events.filter((item) => item !== event),
                      })
                    }
                  />
                  <span>{WEBHOOK_LABELS[event] ?? event}</span>
                </label>
              ))}
            </div>
          </AdminField>
        </div>
      </AdminModal>

      <AdminModal
        open={secretTarget !== null}
        title="设置签名密钥"
        description={`更新 Webhook「${secretTarget?.name ?? ""}」的密钥后，旧签名立即失效，请同步通知接收方。`}
        onClose={() => setSecretTarget(null)}
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setSecretTarget(null)}>取消</AdminButton>
            <AdminButton disabled={savingSecret} onClick={saveSecret}>{savingSecret ? "保存中..." : "保存"}</AdminButton>
          </>
        }
      >
        <AdminField label="签名密钥" required hint={`至少 ${WEBHOOK_SECRET_MIN} 位，建议 32 位以上随机字符串`}>
          <div className="flex gap-2">
            <input className={inputClass} value={secretValue} onChange={(event) => setSecretValue(event.target.value)} placeholder="whsec_..." />
            <AdminButton size="sm" variant="ghost" onClick={() => setSecretValue(randomWebhookSecret())}>
              生成
            </AdminButton>
          </div>
        </AdminField>
      </AdminModal>
    </div>
  );
}

function OpenApiLogsPanel() {
  const [days, setDays] = useState(7);
  const [page, setPage] = useState(1);
  const { data, error, loading } = useAdminLoad<AdminOpenApiLogPage>(
    () => adminOpenApiLogs({ days, page, limit: 20 }),
    [days, page],
  );

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="grid gap-4">
      <div className="flex items-center justify-between">
        <p className="text-[12px] text-[#667085]">最近 {days} 天调用与 Webhook 投递记录。</p>
        <div className="flex gap-1">
          <AdminButton size="sm" variant={days === 7 ? "primary" : "ghost"} onClick={() => { setDays(7); setPage(1); }}>近 7 天</AdminButton>
          <AdminButton size="sm" variant={days === 30 ? "primary" : "ghost"} onClick={() => { setDays(30); setPage(1); }}>近 30 天</AdminButton>
        </div>
      </div>
      {error ? <p className="text-[13px] text-[#b42318]">{error}</p> : null}
      {loading && !data ? (
        <AdminEmpty>加载中...</AdminEmpty>
      ) : !data || data.items.length === 0 ? (
        <AdminEmpty>暂无调用记录。</AdminEmpty>
      ) : (
        <>
          <AdminTable minWidth={960}>
            <thead>
              <tr>
                <Th>时间</Th>
                <Th>客户端</Th>
                <Th>能力 / 上游渠道</Th>
                <Th>请求</Th>
                <Th>状态</Th>
                <Th>耗时</Th>
                <Th>IP</Th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => {
                const vendor =
                  item.apiVendor ||
                  (item.apiConfigProvider ? vendorLabelForProvider(item.apiConfigProvider) : "");
                const channel = [vendor, item.apiConfigName].filter(Boolean).join(" · ");
                return (
                  <tr key={item.id}>
                    <Td>{formatTime(item.createTime)}</Td>
                    <Td>#{item.clientId}</Td>
                    <Td>
                      {item.methodKey ? (
                        <code className="block text-[12px] text-[#344054]">{item.methodKey}</code>
                      ) : null}
                      {channel ? (
                        <span className="mt-0.5 block text-[11px] text-[#667085]">{channel}</span>
                      ) : (
                        <span className="mt-0.5 block text-[11px] text-[#98a2b3]">未命中上游渠道</span>
                      )}
                      {item.apiConfigProvider ? (
                        <span className="block text-[10px] text-[#98a2b3]">{item.apiConfigProvider}</span>
                      ) : null}
                    </Td>
                    <Td><code className="text-[12px]">{item.method} {item.path}</code></Td>
                    <Td>
                      <AdminBadge tone={item.statusCode === 200 ? "green" : item.statusCode >= 400 ? "red" : "orange"}>
                        {item.statusCode}
                      </AdminBadge>
                      {item.message ? <div className="mt-0.5 text-[11px] text-[#98a2b3]">{item.message}</div> : null}
                    </Td>
                    <Td>{item.latencyMs}ms</Td>
                    <Td>{item.ip || "-"}</Td>
                  </tr>
                );
              })}
            </tbody>
          </AdminTable>
          <AdminPagination page={page} totalPages={totalPages} onChange={setPage} />
        </>
      )}

      <div>
        <b className="mb-2 block text-[13px] text-[#0f172a]">Webhook 投递</b>
        {!data || data.deliveries.length === 0 ? (
          <AdminEmpty>暂无投递记录。</AdminEmpty>
        ) : (
          <AdminTable minWidth={720}>
            <thead>
              <tr>
                <Th>时间</Th>
                <Th>事件</Th>
                <Th>Endpoint</Th>
                <Th>结果</Th>
                <Th>尝试</Th>
                <Th>耗时</Th>
              </tr>
            </thead>
            <tbody>
              {data.deliveries.map((item) => (
                <tr key={item.id}>
                  <Td>{formatTime(item.createTime)}</Td>
                  <Td>{item.event}</Td>
                  <Td>#{item.endpointId}</Td>
                  <Td>
                    <AdminBadge tone={item.status === "success" ? "green" : "red"}>{item.status}</AdminBadge>
                    {item.responseStatus ? <div className="mt-0.5 text-[11px] text-[#98a2b3]">HTTP {item.responseStatus}</div> : null}
                  </Td>
                  <Td>{item.attempts}</Td>
                  <Td>{item.durationMs}ms</Td>
                </tr>
              ))}
            </tbody>
          </AdminTable>
        )}
      </div>
    </div>
  );
}
