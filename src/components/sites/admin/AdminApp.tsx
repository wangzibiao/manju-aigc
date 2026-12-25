"use client";

import { useEffect, useMemo, useState } from "react";
import { assetUrl, errorMessage } from "@/lib/api/client";
import { ROLE_LABELS, hasPermission, permissionsForRole, type Permission } from "@/lib/permissions";
import { AdminShell } from "@/components/layout/admin-shell";
import {
  adminChangePassword,
  adminLogout,
  adminProfile,
  adminSession,
  getAdminToken,
  getCachedAdmin,
  setAdminToken,
  setCachedAdmin,
  type AdminProfile,
  type AdminSessionInfo,
} from "@/lib/api/admin";
import { useSite } from "../manju/providers";
import { AdminLogin } from "./AdminLogin";
import {
  AdminButton,
  AdminField,
  AdminModal,
  AdminToastProvider,
  inputClass,
  useAdminToast,
} from "./ui";
import {
  ComicSection,
  GenerationSection,
  type ComicKind,
} from "./sections/ContentSections";
import { CreationTasksSection } from "./sections/CreationTasksSection";
import {
  AgentSitesSection,
  AgentsSection,
  CommissionsSection,
  OrdersSection,
  UsersSection,
} from "./sections/UserAgentSections";
import { SettlementsSection, WithdrawalsSection } from "./sections/AgentFinanceSections";
import { ReviewsSection } from "./sections/ReviewSections";
import { AdminRolesSection } from "./sections/AdminRolesSection";
import { NotificationsSection } from "./sections/NotificationSections";
import { TicketsSection } from "./sections/TicketSections";
import { UserDetailSection } from "./sections/UserDetailSection";
import { ContentLibrarySection } from "./sections/ContentLibrarySection";
import { ContentTemplatesSection } from "./sections/ContentTemplatesSection";
import { AiWorkflowsSection } from "./sections/AiWorkflowsSection";
import { CapabilityRegistrySection } from "./sections/CapabilityRegistrySection";
import { ChannelSpecsSection } from "./sections/ChannelSpecsSection";
import { SkillPlatformSection } from "./sections/SkillPlatformSection";
import { RunSection } from "./sections/RunSection";
import { ContentAssetsSection } from "./sections/ContentAssetsSection";
import { CouponsSection, PackagesSection, RedeemCardsSection } from "./sections/TradeSections";
import { ApiConfigsSection, SystemConfigSection } from "./sections/SystemSections";
import { OpenApiSection, TenantDomainsSection, ThemesSection } from "./sections/PlatformSections";
import { ApiMethodsSection } from "./sections/ApiMethodsSection";
import { PaymentConfigSection } from "./sections/PaymentSections";

type NavKey =
  | "tasks"
  | "generationRecords"
  | "runs"
  | "reviews"
  | "contentLibrary"
  | "aiWorkflows"
  | "capabilityRegistry"
  | "channelSpecs"
  | "skillPlatform"
  | "contentTemplates"
  | "contentAssets"
  | "comicCommerce"
  | "users"
  | "userDetail"
  | "tickets"
  | "agents"
  | "agentSites"
  | "agentCommissions"
  | "agentSettlements"
  | "agentWithdrawals"
  | "paymentOrders"
  | "paymentConfig"
  | "packages"
  | "redeemCards"
  | "coupons"
  | "system"
  | "apis"
  | "tenantDomains"
  | "themeVersions"
  | "openApi"
  | "apiMethods"
  | "notifications"
  | "adminRoles";

type NavItem = {
  key: NavKey;
  label: string;
  subtitle?: string;
  title: string;
  permission: Permission | Permission[];
  hidden?: boolean;
};

type NavGroupDef = {
  title: string;
  keys: NavKey[];
  collapsible?: boolean;
  defaultOpen?: boolean;
};

const NAV_GROUPS: NavGroupDef[] = [
  { title: "内容运营", keys: ["tasks", "generationRecords", "runs", "reviews", "contentLibrary", "aiWorkflows", "capabilityRegistry", "channelSpecs", "skillPlatform", "contentTemplates", "contentAssets", "comicCommerce"] },
  { title: "用户与代理", keys: ["users", "tickets", "agents", "agentSites", "tenantDomains", "agentCommissions", "agentSettlements", "agentWithdrawals"] },
  { title: "交易配置", keys: ["paymentOrders", "paymentConfig", "packages", "redeemCards", "coupons"] },
  { title: "系统工具", keys: ["system", "themeVersions", "apis", "apiMethods", "openApi", "notifications", "adminRoles"] },
];

const NAV_ITEMS: NavItem[] = [
  { key: "tasks", label: "创作任务", title: "创作任务", permission: "tasks:view" },
  { key: "generationRecords", label: "生成记录", title: "生成任务记录", permission: "tasks:view" },
  { key: "runs", label: "运行监控", title: "运行监控与对账", permission: "runs:view" },
  { key: "reviews", label: "内容审核", title: "内容审核队列", permission: "review:view" },
  { key: "contentLibrary", label: "内容/灵感库", title: "内容/灵感库", permission: "content:view" },
  { key: "aiWorkflows", label: "自由画布", title: "自由画布管理", permission: "content:view" },
  { key: "capabilityRegistry", label: "能力注册表", title: "能力与配方注册表", permission: "content:view" },
  { key: "channelSpecs", label: "渠道规格", title: "渠道规格中心", permission: "content:view" },
  { key: "skillPlatform", label: "技能平台", title: "技能平台管理", permission: "content:view" },
  { key: "contentTemplates", label: "内容模板", title: "内容模板", permission: "content:view" },
  { key: "contentAssets", label: "公共素材库", title: "公共素材库", permission: "content:view" },
  { key: "comicCommerce", label: "漫剧带货", title: "漫剧视频带货管理", permission: "content:view" },
  { key: "users", label: "用户管理", title: "用户管理", permission: "users:view" },
  { key: "tickets", label: "客服工单", title: "客服工单", permission: "tickets:view" },
  { key: "userDetail", label: "用户详情", title: "用户详情", permission: "users:view", hidden: true },
  { key: "agents", label: "代理管理", title: "贴牌代理管理", permission: "agents:view" },
  { key: "agentSites", label: "贴牌站点", title: "代理贴牌站点", permission: "agents:view" },
  { key: "tenantDomains", label: "租户域名", title: "多租户域名与品牌", permission: "system:manage" },
  { key: "agentCommissions", label: "佣金记录", title: "代理佣金记录", permission: "agents:view" },
  { key: "agentSettlements", label: "代理结算", title: "代理结算单", permission: "agents:settle" },
  { key: "agentWithdrawals", label: "提现审核", title: "代理提现审核", permission: "agents:settle" },
  { key: "paymentOrders", label: "充值订单", title: "充值订单记录", permission: "trade:view" },
  { key: "paymentConfig", label: "支付配置", title: "支付渠道配置", permission: "system:manage" },
  { key: "packages", label: "会员套餐", title: "会员套餐设置", permission: "trade:config" },
  { key: "redeemCards", label: "卡密管理", title: "卡密生成与兑换记录", permission: "trade:config" },
  { key: "coupons", label: "优惠券", title: "优惠券与核销记录", permission: "trade:config" },
  { key: "system", label: "系统配置", title: "系统配置", permission: "system:manage" },
  { key: "themeVersions", label: "主题发布", title: "主题灰度与回滚", permission: "system:manage" },
  { key: "apis", label: "上游调用配置", subtitle: "服务商 / 地址 / 模型 / 协议", title: "上游服务商与调用配置", permission: "system:manage" },
  { key: "apiMethods", label: "计费项与成本", subtitle: "用户扣点 / 渠道成本 / 使用范围", title: "计费项与渠道成本", permission: ["openapi:manage", "trade:config"] },
  { key: "openApi", label: "开放平台", subtitle: "密钥与 Webhook", title: "开放 API 与 Webhook", permission: "openapi:manage" },
  { key: "notifications", label: "通知推送", title: "通知中心批量推送", permission: "users:manage" },
  { key: "adminRoles", label: "管理员角色", title: "后台角色与权限", permission: "admins:manage" },
];

function NavIcon({ name }: { name: NavKey }) {
  const paths: Record<string, React.ReactNode> = {
    tasks: <><rect x="5" y="4" width="14" height="16" rx="2" /><path d="M9 4h6v3H9zM8 11h8M8 15h5" /></>,
    generationRecords: <><path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8" /><circle cx="12" cy="12" r="3" /></>,
    runs: <><path d="M4 19V5M4 19h16" /><path d="M7 15h3M13 15h4M7 11h5M15 11h2" /><circle cx="19" cy="6" r="2" /></>,
    reviews: <><path d="M9 4h6v3H9zM7 4H5v16h14V4h-2" /><path d="m8.5 13 2.2 2.2L15.5 10" /></>,
    contentLibrary: <><rect x="3" y="4" width="7" height="7" rx="1.5" /><rect x="14" y="4" width="7" height="7" rx="1.5" /><rect x="3" y="15" width="7" height="5" rx="1.5" /><path d="M14 15h7M14 18.5h5" /></>,
    aiWorkflows: <><rect x="3" y="4" width="7" height="6" rx="1.5" /><rect x="14" y="14" width="7" height="6" rx="1.5" /><path d="M10 7h4a3 3 0 0 1 3 3v4M7 10v4a3 3 0 0 0 3 3h4" /></>,
    capabilityRegistry: <><rect x="3" y="4" width="8" height="7" rx="1.5" /><rect x="13" y="4" width="8" height="7" rx="1.5" /><rect x="3" y="14" width="8" height="6" rx="1.5" /><rect x="13" y="14" width="8" height="6" rx="1.5" /></>,
    channelSpecs: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 9h18M9 9v10M6 5v4" /><path d="m15 13 2 2-2 2" /></>,
    skillPlatform: <><path d="m12 3 8 4.5-8 4.5-8-4.5L12 3Z" /><path d="m4 12 8 4.5 8-4.5M4 16.5 12 21l8-4.5" /></>,
    contentTemplates: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M9 9v11" /></>,
    contentAssets: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="8.5" cy="9.5" r="1.8" /><path d="m21 16-4.5-4.5L9 19" /></>,
    comicCommerce: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 4v16M17 4v16M3 9h4M17 9h4M3 15h4M17 15h4" /></>,
    users: <><circle cx="9" cy="8" r="3.2" /><path d="M3.5 20c.6-3.6 2.7-5.5 5.5-5.5s4.9 1.9 5.5 5.5M16 5.5a3 3 0 0 1 0 5.8M17 14.8c2 .6 3.2 2.3 3.5 5.2" /></>,
    agents: <><circle cx="12" cy="6" r="2.5" /><circle cx="5" cy="18" r="2.5" /><circle cx="19" cy="18" r="2.5" /><path d="M12 8.5v3M12 11.5 6.6 16M12 11.5l5.4 4.5" /></>,
    agentSites: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.4 3.8 5.5 3.8 9s-1.3 6.6-3.8 9c-2.5-2.4-3.8-5.5-3.8-9S9.5 5.4 12 3Z" /></>,
    tenantDomains: <><path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1.5 1.5" /><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1.5-1.5" /></>,
    themeVersions: <><circle cx="12" cy="12" r="9" /><circle cx="8.5" cy="9" r="1.2" /><circle cx="15.5" cy="9" r="1.2" /><circle cx="9" cy="15" r="1.2" /><path d="M12 3a9 9 0 0 0 0 18c1.5 0 2-1 1.3-2-.7-1.1 0-2.2 1.4-2.2H17a4 4 0 0 0 4-4c0-5-4-9.8-9-9.8Z" /></>,
    openApi: <><path d="m8 8-4 4 4 4M16 8l4 4-4 4M13 5l-2 14" /></>,
    apiMethods: <><path d="M4 6h16M4 12h16M4 18h10" /><circle cx="18" cy="18" r="2.5" /></>,
    agentCommissions: <><circle cx="12" cy="12" r="8.5" /><path d="M9 9h4.2a2 2 0 0 1 0 4H9h4.4a2 2 0 0 1 0 4H9M12 6v2M12 16v2" /></>,
    agentSettlements: <><path d="M6 3h9l4 4v14H6V3Z" /><path d="M14 3v5h5M9 12h6M9 16h6" /></>,
    agentWithdrawals: <><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10h18M16 15h2" /></>,
    paymentOrders: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z" /><path d="M9 8h6M9 12h6M9 16h3" /></>,
    paymentConfig: <><rect x="2.5" y="5.5" width="19" height="13" rx="2" /><path d="M2.5 10h19M6 14.5h4M15 14.5h3" /></>,
    packages: <><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" /><path d="M4.5 7.8 12 12l7.5-4.2M12 12v8.5" /></>,
    redeemCards: <><path d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2 2 2 0 0 0 0 4 2 2 0 0 1-2 2H5a2 2 0 0 1-2-2 2 2 0 0 0 0-4Z" /><path d="M13 6v2M13 11v2M13 16v2" /></>,
    coupons: <><path d="M4 5h16v4a2 2 0 0 0 0 6v4H4v-4a2 2 0 0 0 0-6V5Z" /><path d="M12 5v14" /></>,
    system: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4v-.2a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.6-1H3v-4h.2a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.6V3h4v.2a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z" /></>,
    apis: <><path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0V8ZM12 17v4" /></>,
    tickets: <><path d="M21 12a8 8 0 0 1-8 8H7l-4 3V12a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8Z" /><path d="M9 11h6M9 15h4" /></>,
    notifications: <><path d="M6 8a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z" /><path d="M10 20a2 2 0 0 0 4 0" /></>,
    adminRoles: <><path d="M12 3 4 6v5c0 4.6 3.2 8.4 8 10 4.8-1.6 8-5.4 8-10V6l-8-3Z" /><path d="m8.8 12 2.2 2.2 4.2-4.4" /></>,
  };
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px]" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

const COMIC_SUBNAV: { key: ComicKind; label: string }[] = [
  { key: "categories", label: "添加分类" },
  { key: "projects", label: "添加项目" },
  { key: "cases", label: "添加案例" },
];

function SectionBody({
  tab,
  comicKind,
  userId,
  onNavigate,
}: {
  tab: NavKey;
  comicKind: ComicKind;
  userId?: number;
  onNavigate: (key: string) => void;
}) {
  switch (tab) {
    case "tasks":
      return <CreationTasksSection />;
    case "generationRecords":
      return <GenerationSection />;
    case "runs":
      return <RunSection />;
    case "reviews":
      return <ReviewsSection />;
    case "userDetail":
      return <UserDetailSection userId={userId ?? 0} onBack={() => onNavigate("users")} />;
    case "notifications":
      return <NotificationsSection />;
    case "adminRoles":
      return <AdminRolesSection />;
    case "contentLibrary":
      return <ContentLibrarySection />;
    case "aiWorkflows":
      return <AiWorkflowsSection />;
    case "capabilityRegistry":
      return <CapabilityRegistrySection />;
    case "channelSpecs":
      return <ChannelSpecsSection />;
    case "skillPlatform":
      return <SkillPlatformSection />;
    case "contentTemplates":
      return <ContentTemplatesSection />;
    case "contentAssets":
      return <ContentAssetsSection />;
    case "comicCommerce":
      return <ComicSection kind={comicKind} />;
    case "users":
      return <UsersSection />;
    case "tickets":
      return <TicketsSection />;
    case "agents":
      return <AgentsSection />;
    case "agentSites":
      return <AgentSitesSection />;
    case "tenantDomains":
      return <TenantDomainsSection />;
    case "agentCommissions":
      return <CommissionsSection />;
    case "agentSettlements":
      return <SettlementsSection />;
    case "agentWithdrawals":
      return <WithdrawalsSection />;
    case "paymentOrders":
      return <OrdersSection />;
    case "paymentConfig":
      return <PaymentConfigSection />;
    case "packages":
      return <PackagesSection />;
    case "redeemCards":
      return <RedeemCardsSection />;
    case "coupons":
      return <CouponsSection />;
    case "system":
      return <SystemConfigSection />;
    case "themeVersions":
      return <ThemesSection />;
    case "apis":
      return <ApiConfigsSection />;
    case "openApi":
      return <OpenApiSection />;
    case "apiMethods":
      return <ApiMethodsSection />;
    default:
      return <GenerationSection />;
  }
}

function hasNavPermission(permissions: readonly string[] | null | undefined, permission: NavItem["permission"]) {
  return Array.isArray(permission)
    ? permission.some((item) => hasPermission(permissions, item))
    : hasPermission(permissions, permission);
}

function resolveAdminTab(value: string | undefined | null): NavKey | null {
  const key = value === "billing" ? "apiMethods" : value;
  return key && NAV_ITEMS.some((item) => item.key === key) ? (key as NavKey) : null;
}

function AdminWorkspace({
  profile,
  session,
  initialTab,
  initialUserId,
  onLogout,
}: {
  profile: AdminProfile;
  session: AdminSessionInfo | null;
  initialTab?: string;
  initialUserId?: number;
  onLogout: () => void;
}) {
  const { config } = useSite();
  const notify = useAdminToast();
  const role = session?.role ?? (profile.role === "super_admin" ? "super_admin" : "agent");
  const permissions = useMemo(
    () => session?.permissions ?? permissionsForRole(role),
    [session, role],
  );
  const isSuper = role === "super_admin";
  const [tab, setTab] = useState<NavKey>(() => resolveAdminTab(initialTab) ?? "tasks");
  const [comicKind, setComicKind] = useState<ComicKind>("categories");
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [passwordForm, setPasswordForm] = useState({ oldPassword: "", newPassword: "", confirm: "" });
  const [passwordSaving, setPasswordSaving] = useState(false);

  const visibleItems = useMemo(
    () =>
      NAV_ITEMS.filter((item) => !item.hidden && hasNavPermission(permissions, item.permission)).map((item) =>
        !isSuper && item.key === "agentSites" ? { ...item, label: "品牌设置", title: "前台品牌设置" } : item,
      ),
    [isSuper, permissions],
  );
  const groups = useMemo(
    () =>
      NAV_GROUPS.map((group) => ({
        title: group.title,
        collapsible: group.collapsible,
        defaultOpen: group.defaultOpen,
        items: group.keys
          .map((key) => visibleItems.find((item) => item.key === key))
          .filter((item): item is NavItem => Boolean(item))
          .map((item) => ({ key: item.key, label: item.label, subtitle: item.subtitle })),
      })).filter((group) => group.items.length > 0),
    [visibleItems],
  );

  const activeTab: NavKey = useMemo(() => {
    const target = NAV_ITEMS.find((item) => item.key === tab);
    const allowed = target ? hasNavPermission(permissions, target.permission) : false;
    return target && allowed ? tab : visibleItems[0]?.key ?? "tasks";
  }, [tab, permissions, visibleItems]);
  const current = NAV_ITEMS.find((item) => item.key === activeTab) ?? NAV_ITEMS[0];

  useEffect(() => {
    const resolved = resolveAdminTab(initialTab);
    if (resolved) setTab(resolved);
  }, [initialTab]);

  useEffect(() => {
    const syncFromUrl = () => {
      const next = resolveAdminTab(new URLSearchParams(window.location.search).get("tab"));
      if (next) setTab(next);
    };
    window.addEventListener("popstate", syncFromUrl);
    return () => window.removeEventListener("popstate", syncFromUrl);
  }, []);

  function choose(key: NavKey) {
    setTab(key);
    if (typeof window !== "undefined") {
      window.history.pushState(null, "", `/admin?tab=${key}`);
    }
  }

  async function handleChangePassword() {
    if (!passwordForm.oldPassword || !passwordForm.newPassword) {
      notify("请填写原密码与新密码", "error");
      return;
    }
    if (passwordForm.newPassword.length < 6) {
      notify("新密码至少 6 位", "error");
      return;
    }
    if (passwordForm.newPassword !== passwordForm.confirm) {
      notify("两次输入的新密码不一致", "error");
      return;
    }
    setPasswordSaving(true);
    try {
      await adminChangePassword(passwordForm.oldPassword, passwordForm.newPassword);
      notify("密码已修改", "success");
      setPasswordOpen(false);
      setPasswordForm({ oldPassword: "", newPassword: "", confirm: "" });
    } catch (err) {
      notify(errorMessage(err), "error");
    } finally {
      setPasswordSaving(false);
    }
  }

  return (
    <AdminShell
      brand={{
        name: config?.brand_name || "屾哥漫剧带货",
        subtitle: "运营管理后台",
        logoUrl: config?.logo_url ? assetUrl(config.logo_url) : undefined,
        logoText: config?.logo_text,
      }}
      groups={groups}
      activeKey={activeTab}
      onSelect={(key) => choose(key as NavKey)}
      renderIcon={(key) => <NavIcon name={key as NavKey} />}
      subNav={COMIC_SUBNAV}
      subActive={comicKind}
      onSubSelect={(key) => setComicKind(key as ComicKind)}
      subParentKeys={["comicCommerce"]}
      title={current.title}
      subtitle={`${current.label}${current.subtitle ? `（${current.subtitle}）` : ""} · 运营管理控制台`}
      actions={
        <>
          <span className="hidden items-center gap-2 rounded-full border border-[#e4e9f2] bg-[#f8fafc] px-3 py-1.5 text-[12px] text-[#344054] sm:inline-flex">
            {profile.nickname || profile.username}
            <span className="text-[#98a2b3]">{ROLE_LABELS[role]}</span>
          </span>
          <AdminButton size="sm" variant="ghost" onClick={() => window.open("/console", "_blank", "noopener")}>打开前台</AdminButton>
          <AdminButton size="sm" variant="ghost" onClick={() => setPasswordOpen(true)}>修改密码</AdminButton>
          <AdminButton size="sm" variant="ghost" onClick={onLogout}>退出登录</AdminButton>
        </>
      }
    >
      <div className="grid gap-5">
        <SectionBody tab={activeTab} comicKind={comicKind} userId={initialUserId} onNavigate={(key) => choose(key as NavKey)} />
      </div>
      <AdminModal
        open={passwordOpen}
        title="修改密码"
        onClose={() => setPasswordOpen(false)}
        width="440px"
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setPasswordOpen(false)}>取消</AdminButton>
            <AdminButton onClick={() => void handleChangePassword()} disabled={passwordSaving}>{passwordSaving ? "保存中..." : "确认修改"}</AdminButton>
          </>
        }
      >
        <div className="grid gap-4">
          <AdminField label="原密码" required>
            <input type="password" className={inputClass} value={passwordForm.oldPassword} onChange={(event) => setPasswordForm({ ...passwordForm, oldPassword: event.target.value })} />
          </AdminField>
          <AdminField label="新密码" required hint="至少 6 位。">
            <input type="password" className={inputClass} value={passwordForm.newPassword} onChange={(event) => setPasswordForm({ ...passwordForm, newPassword: event.target.value })} />
          </AdminField>
          <AdminField label="确认新密码" required>
            <input type="password" className={inputClass} value={passwordForm.confirm} onChange={(event) => setPasswordForm({ ...passwordForm, confirm: event.target.value })} />
          </AdminField>
        </div>
      </AdminModal>
    </AdminShell>
  );
}

function AdminRoot({ initialTab, initialUserId }: { initialTab?: string; initialUserId?: number }) {
  const [authState, setAuthState] = useState<"checking" | "guest" | "ready">("checking");
  const [profile, setProfile] = useState<AdminProfile | null>(getCachedAdmin());
  const [session, setSession] = useState<AdminSessionInfo | null>(null);

  useEffect(() => {
    let cancelled = false;
    const token = getAdminToken();
    const expire = () => {
      setProfile(null);
      setSession(null);
      setAuthState("guest");
    };
    window.addEventListener("admin-auth-expired", expire);

    Promise.resolve().then(async () => {
      if (cancelled) return;
      if (!token) {
        setAuthState("guest");
        return;
      }
      try {
        const result = await adminProfile({ timeoutMs: 12_000 });
        if (cancelled) return;
        setCachedAdmin(result);
        setProfile(result);
        setAuthState("ready");
        try {
          const info = await adminSession({ timeoutMs: 12_000 });
          if (!cancelled) setSession(info);
        } catch {
          if (!cancelled) setSession(null);
        }
      } catch {
        if (cancelled) return;
        setProfile(null);
        setSession(null);
        setAuthState("guest");
      }
    });

    return () => {
      cancelled = true;
      window.removeEventListener("admin-auth-expired", expire);
    };
  }, []);

  async function handleLogout() {
    try {
      await adminLogout();
    } catch {
      // ignore network errors, still clear local session
    }
    setAdminToken(null);
    setCachedAdmin(null);
    setProfile(null);
    setSession(null);
    setAuthState("guest");
  }

  if (authState === "checking") {
    return (
      <main className="admin-root grid min-h-screen place-items-center bg-[#f3f5f9] text-[13px] text-[#7b8698]">
        正在验证登录状态...
      </main>
    );
  }

  if (authState === "guest" || !profile) {
    return (
      <AdminLogin
        onSuccess={(result) => {
          setProfile(result.admin);
          setAuthState("ready");
          void adminSession().then(setSession).catch(() => setSession(null));
        }}
      />
    );
  }

  return (
    <AdminWorkspace
      profile={profile}
      session={session}
      initialTab={initialTab}
      initialUserId={initialUserId}
      onLogout={() => void handleLogout()}
    />
  );
}

export function AdminApp({ initialTab, initialUserId }: { initialTab?: string; initialUserId?: number }) {
  return (
    <AdminToastProvider>
      <AdminRoot initialTab={initialTab} initialUserId={initialUserId} />
    </AdminToastProvider>
  );
}
