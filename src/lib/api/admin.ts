import { ApiError } from "./client";
import type { ApiMethodBillingMode } from "@/lib/api-method-catalog";
import type { AdminRole, Permission } from "@/lib/permissions";
import type {
  ApiEnvelope,
  ComicCase,
  ComicCategory,
  ComicProject,
  GenerationRecord,
  Paged,
  ReverseTask,
} from "./types";

export const ADMIN_TOKEN_KEY = "admin_token";
export const ADMIN_PROFILE_KEY = "admin_profile";

export type AdminProfile = {
  id: number;
  username: string;
  nickname: string;
  role: string;
  agent_id: number;
  status?: number;
  last_login_at?: number;
};

export type AdminLoginResult = {
  token: string;
  admin: AdminProfile;
};

export type AdminSessionInfo = {
  id: number;
  username: string;
  nickname: string;
  role: AdminRole;
  agent_id: number;
  permissions: Permission[];
};

export type AdminRoleAccount = {
  id: number;
  admin_id: string;
  username: string;
  role: AdminRole;
  create_time: string;
  update_time: string;
};

export type AdminPointLog = {
  id?: number;
  points?: number;
  balance?: number;
  scene?: string;
  remark?: string;
  create_time?: number;
  createTime?: string;
  api_config_id?: number | null;
  api_config_name?: string;
  api_vendor?: string;
};

export type AdminUserDetailData = {
  user: AdminUser | null;
  pointLogs: AdminPointLog[];
  orders: AdminOrder[];
  errors: string[];
};

export type AdminUser = {
  id: number;
  agent_id: number;
  username: string;
  nickname: string;
  mobile: string;
  email: string;
  status: number;
  points: number;
  remark: string;
  create_time: number;
  update_time: number;
  agent_name?: string;
  agent_username?: string;
};

export type AdminPackageExtra = {
  packageId: number;
  bonusPoints: number;
  validDays: number;
  recommended: boolean;
  channelPriceCents: number;
  updateBy: string;
  updateTime: string;
};

export type AdminPackage = {
  id: number;
  name: string;
  points: number;
  price: number;
  virtual_product_id: string;
  status: number;
  sort: number;
  remark: string;
  create_time?: number;
  update_time?: number;
  extra?: AdminPackageExtra | null;
};

export type AdminRedeemCard = {
  id: number;
  code: string;
  points: number;
  status: number;
  used_by: number;
  used_at: number;
  expires_at: number;
  remark: string;
  create_time: number;
  used_username?: string;
  used_nickname?: string;
};

export type AdminCoupon = {
  id: number;
  name: string;
  type: string;
  value: number;
  thresholdCents: number;
  startTime: number;
  endTime: number;
  status: number;
  total: number;
  used: number;
  createTime: number;
  updateTime: number;
};

export type AdminCouponRedemption = {
  id: number;
  couponId: number;
  couponName: string;
  externalUserId: string;
  orderNo: string;
  amountCents: number;
  discountCents: number;
  status: string;
  createTime: number;
};

export type AdminCouponRedemptionPage = {
  items: AdminCouponRedemption[];
  total: number;
  page: number;
  pageSize: number;
};

export type AdminNotificationCampaign = {
  id: number;
  title: string;
  content: string;
  link: string;
  type: string;
  audience: string;
  audienceValue: string;
  recipientCount: number;
  createdBy: string;
  createTime: number;
};

export type AdminNotificationCampaignPage = {
  items: AdminNotificationCampaign[];
  total: number;
  page: number;
  pageSize: number;
};

export type AdminNotificationPreview = {
  count: number;
  audienceLabel: string;
  sample: { id: string; name: string }[];
};

export type AdminBillingPriceRules = {
  inputPoint: number;
  outputPoint: number;
};

export type AdminBillingDynamicRules = {
  cacheHitMultiplier: number;
  peakMultiplier: number;
  peakRules: AdminCostPeakRules;
};

export type AdminBillingOption = {
  value: string;
  label: string;
  hint?: string;
};

export type AdminBillingToolOption = {
  value: string;
  label: string;
  group: string;
  models: string[];
  scenes: string[];
  vendorLabel?: string;
  typeLabel?: string;
  isLegacy?: boolean;
};

export type AdminBillingCostUnitOption = {
  value: string;
  label: string;
  hint: string;
  priceLabel: string;
  supportsResolutionTiers: boolean;
  usesTokenPrices: boolean;
  supportsCachePricing: boolean;
  supportsPeakPricing: boolean;
};

export type AdminCostPeakWindow = {
  start: string;
  end: string;
};

export type AdminCostPeakRules = {
  timezone: string;
  weekdays: number[];
  windows: AdminCostPeakWindow[];
  holidays: string[];
};

export type AdminChannelCostItem = {
  id: number;
  name: string;
  provider: string;
  vendorLabel: string;
  scene: string;
  sceneLabel: string;
  model: string;
  protocol: string;
  endpoint: string;
  status: number;
  toolKey: string;
  toolName: string;
  costUnit: string;
  costUnitLabel: string;
  priceCents: number;
  resolutionPrices: Record<string, number>;
  inputPriceCents: number;
  outputPriceCents: number;
  cacheHitInputPriceCents: number;
  peakMultiplier: number;
  peakRules: AdminCostPeakRules;
  configured: boolean;
  summary: string;
  referenceCostCents: number;
  referenceLabel: string;
  updateTime: number;
  openApiMethods: Array<{ key: string; name: string }>;
  frontProvider: "image" | "video" | "";
  frontScene: boolean;
};

export type AdminBillingMethodScenario = {
  key: string;
  label: string;
  resolution?: string;
  points: number;
  revenueCents: number;
  costConfigured: boolean;
  costCents: number;
  profitCents: number;
  marginBp: number | null;
};

export type AdminBillingMethodChannel = {
  configId: number;
  name: string;
  provider: string;
  vendorLabel: string;
  model: string;
  scene: string;
  priority: number;
  status: number;
  enabled: boolean;
  costConfigured: boolean;
  costUnit: string;
  costUnitLabel: string;
  costSummary: string;
  referenceCostCents: number;
  referenceLabel: string;
};

export type AdminBillingMethodEconomics = {
  id: number;
  key: string;
  name: string;
  type: string;
  typeLabel: string;
  status: number;
  enabled: boolean;
  provider: string;
  vendorLabel: string;
  vendorLabels: string[];
  points: number;
  pointsSource: "method";
  matrixId: null;
  memberLevel: string;
  billingMode: ApiMethodBillingMode;
  billingModeLabel: string;
  unit: string;
  priceRules: AdminBillingPriceRules;
  priceTiers: Record<string, number>;
  dynamicRules: AdminBillingDynamicRules;
  priceTierSummary: string;
  dynamicSummary: string;
  pricingSummary: string;
  revenueCents: number;
  costConfigured: boolean;
  costCents: number;
  profitCents: number;
  marginBp: number | null;
  costSummary: string;
  referenceLabel: string;
  channels: AdminBillingMethodChannel[];
  scenarios: AdminBillingMethodScenario[];
  frontTools: Array<{ key: string; label: string; group: string }>;
};

export type AdminFrontToolMappingOption = {
  key: string;
  label: string;
  group: string;
  targetMethodKey: string;
  defaultMethodKey: string;
  customized: boolean;
  options: Array<{ key: string; name: string; enabled: boolean }>;
};

export type AdminBillingMatrixOverview = {
  pointValueCents: number;
  packageCount: number;
  warning: string;
  channels: AdminChannelCostItem[];
  methods: AdminBillingMethodEconomics[];
  options: {
    tools: AdminBillingToolOption[];
    memberLevels: AdminBillingOption[];
    costUnits: AdminBillingCostUnitOption[];
    resolutions: string[];
  };
  toolMappings: AdminFrontToolMappingOption[];
};

export type AdminChannelCostInput = {
  configId: number;
  costUnit: string;
  priceCents?: number;
  resolutionPrices?: Record<string, number>;
  inputPriceCents?: number;
  outputPriceCents?: number;
  cacheHitInputPriceCents?: number;
  peakMultiplier?: number;
  peakTimezone?: string;
  peakWeekdays?: number[];
  peakWindows?: string | AdminCostPeakWindow[];
  peakHolidays?: string | string[];
};

export type AdminTicket = {
  id: number;
  userId: string;
  username: string;
  category: string;
  subject: string;
  content: string;
  status: string;
  priority: string;
  assignedAdminId: string;
  assignedName: string;
  firstResponseTime: number;
  lastReplyTime: number;
  closedTime: number;
  createTime: number;
  updateTime: number;
  overdue: boolean;
  firstResponseSeconds: number;
};

export type AdminTicketMessage = {
  id: number;
  senderType: string;
  senderId: string;
  senderName: string;
  content: string;
  createTime: number;
};

export type AdminTicketPage = {
  items: AdminTicket[];
  total: number;
  page: number;
  pageSize: number;
  stats: {
    open: number;
    pending: number;
    resolved: number;
    closed: number;
    overdue: number;
    avgFirstResponseSeconds: number;
  };
};

export type AdminComicData = {
  categories: ComicCategory[];
  projects: ComicProject[];
  cases: ComicCase[];
};

export type AdminSystemConfigRow = {
  id?: number;
  config_key: string;
  config_label: string;
  config_value: string;
  value_type: string;
  group_name: string;
  remark: string;
  sort: number;
};

export type AdminApiConfigStats = {
  requests: number;
  succeeded: number;
  failed: number;
  successRate: number | null;
  avgLatencyMs: number | null;
  lastCallAt: string | null;
  taskCount: number;
  pointsConsumed: number;
  upstreamCost: number;
};

export type AdminApiConfig = {
  id: number;
  name: string;
  provider: string;
  scene: string;
  endpoint: string;
  api_key: string;
  has_api_key?: boolean;
  model: string;
  status: number;
  priority: number;
  extra: string;
  protocol?: string;
  params?: string;
  workspace_id?: string;
  used_by_methods?: {
    id: number;
    key: string;
    name: string;
    enabled: boolean;
    via?: "bound" | "route" | "both";
    primary?: boolean;
    route_enabled?: boolean;
  }[];
  stats?: AdminApiConfigStats;
};

export type AdminApiConfigTestResult = {
  ok: boolean;
  reachable: boolean;
  httpStatus: number;
  latencyMs: number;
  message: string;
  checkedAt: string;
};

export type AdminAgent = {
  id: number;
  agent_code: string;
  username: string;
  name: string;
  contact_name: string;
  mobile: string;
  wechat: string;
  commission_rate: number;
  status: number;
  create_time?: number;
};

export type AdminAgentSite = {
  id: number;
  agent_id: number;
  agent_name?: string;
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

export type AdminCommission = {
  id: number;
  agent_id: number;
  agent_name?: string;
  user_id: number;
  user_username?: string;
  user_nickname?: string;
  order_no: string;
  amount: number;
  commission?: number;
  rate?: number;
  commission_amount?: number;
  commission_rate?: number;
  status: string;
  create_time: number;
};

export type AdminOrder = {
  id: number;
  order_no: string;
  user_id: number;
  agent_id: number;
  package_id: number;
  package_name: string;
  points: number;
  amount: number;
  channel: string;
  status: string;
  trade_no?: string;
  create_time: number;
  pay_time?: number;
  paid_time?: number;
  user_username?: string;
  user_nickname?: string;
  agent_name?: string;
};

export type AdminOrderPage = Paged<AdminOrder> & {
  summary?: {
    order_count: number;
    paid_count: number;
    paid_amount: number;
    pending_count: number;
  };
};

export type AdminOrderSupplement = {
  id: number;
  orderNo: string;
  userId: string;
  agentId: string;
  points: number;
  amountCents: number;
  reason: string;
  adminId: string;
  createTime: number;
};

export type AdminOrderSupplementPage = {
  items: AdminOrderSupplement[];
  total: number;
  page: number;
  pageSize: number;
};

export type AdminTaskDetail = ReverseTask & {
  raw_result?: Record<string, unknown>;
};

export type AdminGenerationRecord = GenerationRecord & {
  agent_id?: number;
  user?: { id?: number; username?: string; nickname?: string; mobile?: string; email?: string } | null;
  username?: string;
  raw_result?: Record<string, unknown>;
};

type AdminRequestOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  formData?: FormData;
  signal?: AbortSignal;
  timeoutMs?: number;
};

/** 默认超时：GET/POST 等 JSON 接口 30 秒；上传不设默认超时。 */
const DEFAULT_ADMIN_TIMEOUT = 30_000;

function isTimeoutError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "TimeoutError") ||
    (error instanceof Error && error.name === "TimeoutError")
  );
}

export function getAdminToken(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(ADMIN_TOKEN_KEY) || "";
}

export function setAdminToken(token: string | null): void {
  if (typeof window === "undefined") return;
  if (token) {
    window.localStorage.setItem(ADMIN_TOKEN_KEY, token);
  } else {
    window.localStorage.removeItem(ADMIN_TOKEN_KEY);
  }
}

export function getCachedAdmin(): AdminProfile | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(ADMIN_PROFILE_KEY);
    return raw ? (JSON.parse(raw) as AdminProfile) : null;
  } catch {
    return null;
  }
}

export function setCachedAdmin(admin: AdminProfile | null): void {
  if (typeof window === "undefined") return;
  if (admin) {
    window.localStorage.setItem(ADMIN_PROFILE_KEY, JSON.stringify(admin));
  } else {
    window.localStorage.removeItem(ADMIN_PROFILE_KEY);
  }
}

async function performAdminRequest<T>(url: string, options: AdminRequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const token = getAdminToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let payload: BodyInit | undefined;
  if (options.formData) {
    payload = options.formData;
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(options.body);
  }

  const timeoutMs = options.timeoutMs ?? (options.formData ? 0 : DEFAULT_ADMIN_TIMEOUT);
  const signal = options.signal ?? (timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined);

  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? "GET",
      headers,
      body: payload,
      signal,
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    if (isTimeoutError(error)) throw new ApiError("请求超时，请检查网络或稍后重试", 0, 504);
    throw new ApiError("网络请求失败，请检查网络或接口地址", 0, 0);
  }

  let json: unknown = null;
  try {
    json = await response.json();
  } catch (error) {
    if (isTimeoutError(error)) throw new ApiError("请求超时，请检查网络或稍后重试", 0, 504);
    json = null;
  }

  const envelope = json as ApiEnvelope<T> | null;
  if (!envelope || typeof envelope.code !== "number") {
    throw new ApiError(`接口返回异常（HTTP ${response.status}）`, response.status, response.status);
  }
  if (envelope.code !== 0) {
    if (envelope.code === 401 || response.status === 401) {
      setAdminToken(null);
      setCachedAdmin(null);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("admin-auth-expired"));
      }
    }
    throw new ApiError(envelope.message || "请求失败", envelope.code, response.status);
  }

  return envelope.data;
}

export function adminRequest<T>(path: string, options: AdminRequestOptions = {}): Promise<T> {
  return performAdminRequest<T>(`/api/manage${path}`, options);
}

/** 本地自有后台接口（/api/admin/*），不经源站转发。 */
export function localAdminRequest<T>(path: string, options: AdminRequestOptions = {}): Promise<T> {
  return performAdminRequest<T>(path, options);
}

function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== "") search.set(key, String(value));
  });
  const text = search.toString();
  return text ? `?${text}` : "";
}

export function adminLogin(username: string, password: string) {
  return localAdminRequest<AdminLoginResult>("/api/manage/auth/login", {
    method: "POST",
    body: { username, password },
  });
}

export function adminProfile(options: Pick<AdminRequestOptions, "timeoutMs"> = {}) {
  return localAdminRequest<AdminProfile>("/api/manage/auth/profile", options);
}

export function adminSession(options: Pick<AdminRequestOptions, "timeoutMs"> = {}) {
  return localAdminRequest<AdminSessionInfo>("/api/admin/session", options);
}

export function adminRoles() {
  return localAdminRequest<AdminRoleAccount[]>("/api/admin/roles");
}

export function adminSaveRole(data: { admin_id: number; username?: string; role: AdminRole }) {
  return localAdminRequest<{ admin_id: string; role: AdminRole }>("/api/admin/roles", {
    method: "PATCH",
    body: data,
  });
}

export function adminUserDetail(id: number) {
  return localAdminRequest<AdminUserDetailData>(`/api/admin/users/${id}`);
}

export function adminAdjustPoints(id: number, points: number, remark: string) {
  return localAdminRequest<{ beforePoints: number | null; afterPoints: number | null }>(
    `/api/admin/users/${id}/points`,
    { method: "POST", body: { points, remark } },
  );
}

export function adminLogout() {
  return localAdminRequest<unknown>("/api/manage/auth/logout", { method: "POST" });
}

export function adminChangePassword(oldPassword: string, newPassword: string) {
  return localAdminRequest<unknown>("/api/manage/auth/password", {
    method: "POST",
    body: { old_password: oldPassword, new_password: newPassword },
  });
}

export function adminUsers(
  params: { page?: number; limit?: number; keyword?: string; agent_id?: number } = {},
) {
  return adminRequest<Paged<AdminUser>>(`/admin/users${query(params)}`);
}

export function adminSaveUser(data: Record<string, unknown>, id = 0) {
  return adminRequest<{ id: number }>(id > 0 ? `/admin/users/${id}` : "/admin/users", {
    method: id > 0 ? "PUT" : "POST",
    body: data,
  });
}

export function adminDeleteUser(id: number) {
  return adminRequest<unknown>(`/admin/users/${id}`, { method: "DELETE" });
}

export function adminPackages() {
  return localAdminRequest<AdminPackage[]>("/api/admin/packages");
}

export function adminSavePackageExtra(data: {
  packageId: number;
  bonusPoints: number;
  validDays: number;
  recommended: boolean;
  channelPriceCents: number;
}) {
  return localAdminRequest<AdminPackageExtra>("/api/admin/packages/extras", {
    method: "POST",
    body: data,
  });
}

export function adminSavePackage(data: Record<string, unknown>, id = 0) {
  return adminRequest<{ id: number }>(id > 0 ? `/admin/packages/${id}` : "/admin/packages", {
    method: id > 0 ? "PUT" : "POST",
    body: data,
  });
}

export function adminDeletePackage(id: number) {
  return adminRequest<unknown>(`/admin/packages/${id}`, { method: "DELETE" });
}

export function adminRedeemCards(params: { page?: number; limit?: number; status?: string } = {}) {
  return adminRequest<Paged<AdminRedeemCard>>(`/admin/redeem-cards${query(params)}`);
}

export function adminGenerateRedeemCards(data: {
  count: number;
  points: number;
  prefix: string;
  expires_at: string;
  remark: string;
}) {
  return adminRequest<{ codes: string[]; count: number; points: number; expires_at: number }>(
    "/admin/redeem-cards/generate",
    { method: "POST", body: data },
  );
}

export function adminUpdateRedeemCard(id: number, data: Record<string, unknown>) {
  return adminRequest<unknown>(`/admin/redeem-cards/${id}`, { method: "PUT", body: data });
}

export function adminBillingMatrix() {
  return localAdminRequest<AdminBillingMatrixOverview>("/api/admin/trade/billing");
}

export async function adminUpdateChannelCost(data: AdminChannelCostInput) {
  const result = await localAdminRequest<{
    method: unknown;
    channels: Array<{ id: number; pricing: Record<string, unknown>; summary: string }>;
  }>("/api/admin/api-methods/save", {
    method: "PUT",
    body: { channelCosts: [data] },
  });
  const saved = result.channels[0];
  if (!saved) throw new Error("保存成本配置失败");
  return saved;
}

export function adminSaveFrontToolMappings(data: { mappings: Record<string, string | null> }) {
  return localAdminRequest<{
    aliases: Record<string, string>;
    overrides: Record<string, string | null>;
  }>("/api/admin/trade/billing/tool-methods", { method: "PUT", body: data });
}

export function adminCoupons() {
  return localAdminRequest<AdminCoupon[]>("/api/admin/trade/coupons");
}

export function adminSaveCoupon(data: Record<string, unknown>, id = 0) {
  return localAdminRequest<AdminCoupon>("/api/admin/trade/coupons", {
    method: id ? "PATCH" : "POST",
    body: id ? { ...data, id } : data,
  });
}

export function adminDeleteCoupon(id: number) {
  return localAdminRequest<null>(`/api/admin/trade/coupons${query({ id })}`, { method: "DELETE" });
}

export function adminCouponRedemptions(
  params: { page?: number; limit?: number; couponId?: number; status?: string; keyword?: string } = {},
) {
  return localAdminRequest<AdminCouponRedemptionPage>(
    `/api/admin/trade/coupons/redemptions${query(params)}`,
  );
}

export function adminReviewCouponRedemption(data: { id: number; status: string; remark?: string }) {
  return localAdminRequest<AdminCouponRedemption>("/api/admin/trade/coupons/redemptions", {
    method: "PATCH",
    body: data,
  });
}

export function adminNotificationCampaigns(params: { page?: number; limit?: number } = {}) {
  return localAdminRequest<AdminNotificationCampaignPage>(
    `/api/admin/notifications/campaigns${query(params)}`,
  );
}

export function adminPreviewNotification(data: Record<string, unknown>) {
  return localAdminRequest<AdminNotificationPreview>("/api/admin/notifications/campaigns", {
    method: "POST",
    body: { ...data, action: "preview" },
  });
}

export function adminSendNotification(data: Record<string, unknown>) {
  return localAdminRequest<AdminNotificationCampaign>("/api/admin/notifications/campaigns", {
    method: "POST",
    body: { ...data, action: "send" },
  });
}

export function adminTickets(
  params: { page?: number; limit?: number; status?: string; keyword?: string; mine?: number; overdue?: number } = {},
) {
  return localAdminRequest<AdminTicketPage>(`/api/admin/tickets${query(params)}`);
}

export function adminTicketDetail(id: number) {
  return localAdminRequest<{ ticket: AdminTicket; messages: AdminTicketMessage[] }>(
    `/api/admin/tickets${query({ id })}`,
  );
}

export function adminReplyTicket(ticketId: number, content: string) {
  return localAdminRequest<{ ticket: AdminTicket; message: AdminTicketMessage }>("/api/admin/tickets", {
    method: "PATCH",
    body: { action: "reply", ticketId, content },
  });
}

export function adminAssignTicket(ticketId: number) {
  return localAdminRequest<AdminTicket>("/api/admin/tickets", {
    method: "PATCH",
    body: { action: "assign", ticketId },
  });
}

export function adminUpdateTicketStatus(
  ticketId: number,
  status: "open" | "pending" | "resolved" | "closed",
) {
  return localAdminRequest<AdminTicket>("/api/admin/tickets", {
    method: "PATCH",
    body: { action: "status", ticketId, status },
  });
}

export function adminDeleteRedeemCard(id: number) {
  return adminRequest<unknown>(`/admin/redeem-cards/${id}`, { method: "DELETE" });
}

export function adminComicData() {
  return adminRequest<AdminComicData>("/admin/comic-commerce");
}

export function adminSaveComicCategory(data: Record<string, unknown>) {
  return adminRequest<{ id: number }>("/admin/comic-commerce/categories", { method: "POST", body: data });
}

export function adminSaveComicProject(data: Record<string, unknown>) {
  return adminRequest<{ id: number }>("/admin/comic-commerce/projects", { method: "POST", body: data });
}

export function adminSaveComicCase(data: Record<string, unknown>) {
  return adminRequest<{ id: number }>("/admin/comic-commerce/cases", { method: "POST", body: data });
}

export function adminDeleteComicItem(kind: "categories" | "projects" | "cases", id: number) {
  return adminRequest<unknown>(`/admin/comic-commerce/${kind}/${id}`, { method: "DELETE" });
}

export function adminUploadComic(file: File) {
  const data = new FormData();
  data.append("file", file, file.name);
  return adminRequest<{ url: string }>("/admin/comic-commerce/upload", { method: "POST", formData: data });
}

export function adminExportComic() {
  return adminRequest<{ version: number; exported_at: string; categories: unknown[]; projects: unknown[]; cases: unknown[] }>(
    "/admin/comic-commerce/export",
  );
}

export function adminImportComic(
  payload: { categories?: unknown[]; projects?: unknown[]; cases?: unknown[] },
) {
  return adminRequest<{ categories: number; projects: number; cases: number; skipped: number; warnings: string[] }>(
    "/admin/comic-commerce/import",
    {
      method: "POST",
      body: { data: payload, archive_media: false, allow_missing_images: true },
      timeoutMs: 120_000,
    },
  );
}

export function adminSystemConfig() {
  return adminRequest<Record<string, AdminSystemConfigRow>>("/admin/system-config");
}

export function adminSaveSystemConfig(configs: Record<string, string>) {
  return adminRequest<unknown>("/admin/system-config", { method: "PUT", body: { configs } });
}

export type AdminStorageStatus = {
  enabled: boolean;
  ready: boolean;
  backend: "s3" | "local";
  reason: string;
  endpointHost: string;
  bucket: string;
  region: string;
  forcePathStyle: boolean;
  publicBaseUrl: string;
  keyPrefix: string;
  signedUrlTtl: number;
  originalRetentionDays: number;
  finalRetentionDays: number;
};

export type AdminStorageCleanupResult = {
  scanned: number;
  deleted: number;
  failed: number;
  samples: string[];
};

export type AdminStorageMigrationResult = {
  dryRun: boolean;
  ready: boolean;
  scanned: number;
  migrated: number;
  skipped: number;
  failed: number;
  localDeleted: number;
  keys: string[];
  errors: string[];
};

export function adminStorageStatus() {
  return adminRequest<AdminStorageStatus>("/admin/storage/status");
}

export function adminStorageCleanup(limit = 100) {
  return adminRequest<AdminStorageCleanupResult>("/admin/storage/cleanup", {
    method: "POST",
    body: { limit },
  });
}

export function adminStorageMigrate(input: { dry_run?: boolean; limit?: number; delete_local?: boolean } = {}) {
  return adminRequest<AdminStorageMigrationResult>("/admin/storage/migrate", {
    method: "POST",
    body: input,
    timeoutMs: 300_000,
  });
}

export function adminUploadSystemAsset(
  kind:
    | "logo"
    | "favicon"
    | "home-bg"
    | "home-demo-video"
    | "customer-service-qrcode"
    | "miniapp-share-cover",
  file: File,
) {
  const data = new FormData();
  data.append("file", file, file.name);
  return adminRequest<{ url: string }>(`/admin/system-config/${kind}`, { method: "POST", formData: data });
}

export type AdminApiConfigsPayload = {
  configs: AdminApiConfig[];
  vendor_urls: Record<string, string>;
  vendor_keys: Record<string, boolean>;
};

export async function adminApiConfigs(): Promise<AdminApiConfigsPayload> {
  const [configs, vendorUrls] = await Promise.all([
    adminRequest<AdminApiConfig[]>("/admin/api-configs"),
    adminRequest<{ vendor_urls: Record<string, string>; vendor_keys?: Record<string, boolean> }>("/admin/api-configs/vendor-urls"),
  ]);
  return {
    configs,
    vendor_urls: vendorUrls.vendor_urls ?? {},
    vendor_keys: vendorUrls.vendor_keys ?? {},
  };
}

export function adminSaveApiConfig(data: Record<string, unknown>, id = 0) {
  return adminRequest<{ id: number }>(id > 0 ? `/admin/api-configs/${id}` : "/admin/api-configs", {
    method: id > 0 ? "PUT" : "POST",
    body: data,
  });
}

export function adminDeleteApiConfig(id: number) {
  return adminRequest<unknown>(`/admin/api-configs/${id}`, { method: "DELETE" });
}

export function adminSaveVendorApiKey(vendor: string, apiKey: string, providerCodes: string[] = []) {
  return adminRequest<{ vendor: string; updated: number }>("/admin/api-configs/vendor-key", {
    method: "POST",
    body: { vendor, api_key: apiKey, provider_codes: providerCodes },
  });
}

export function adminSaveVendorOpenUrl(vendor: string, openUrl: string) {
  return adminRequest<{ vendor: string; open_url: string; overridden: boolean }>(
    "/admin/api-configs/vendor-urls",
    {
      method: "POST",
      body: { vendor, open_url: openUrl },
    },
  );
}

export function adminTestApiConfig(id: number) {
  return adminRequest<AdminApiConfigTestResult>(`/admin/api-configs/${id}/test`, {
    method: "POST",
    body: {},
  });
}

export function adminUpdateApiConfigPriority(id: number, priority: number) {
  return adminRequest<{ id: number; priority: number }>(`/admin/api-configs/${id}/priority`, {
    method: "PATCH",
    body: { priority },
  });
}

export function adminAgents() {
  return adminRequest<AdminAgent[]>("/admin/agents");
}

export function adminSaveAgent(data: Record<string, unknown>, id = 0) {
  return adminRequest<{ id: number }>(id > 0 ? `/admin/agents/${id}` : "/admin/agents", {
    method: id > 0 ? "PUT" : "POST",
    body: data,
  });
}

export function adminDeleteAgent(id: number) {
  return adminRequest<unknown>(`/admin/agents/${id}`, { method: "DELETE" });
}

export type AdminAgentNode = {
  agentId: string;
  username: string;
  name: string;
  agentCode: string;
  parentAgentId: string;
  level: number;
  directRate: number;
  subRate: number;
  status: number;
  children: number;
};

export type AdminAgentTree = {
  items: AdminAgentNode[];
  total: number;
  remoteCount: number;
  scopedAgentId: string;
  error: string;
};

export function adminAgentTree() {
  return localAdminRequest<AdminAgentTree>("/api/admin/agents/tree");
}

export function adminUpdateAgentRelation(data: {
  agentId: string;
  parentAgentId: string;
  subRate: number;
}) {
  return localAdminRequest<AdminAgentNode>("/api/admin/agents/tree", {
    method: "PATCH",
    body: data,
  });
}

export function adminSyncAgentBusiness() {
  return localAdminRequest<{
    commissionCount: number;
    subCount: number;
    siteCount: number;
    errors: string[];
  }>("/api/admin/agents/sync", { method: "POST" });
}

export type AdminSettlement = {
  id: number;
  agentId: string;
  agentName: string;
  periodStart: number;
  periodEnd: number;
  amountCents: number;
  commissionCount: number;
  status: string;
  remark: string;
  createdBy: string;
  paidBy: string;
  paidTime: number;
  createTime: number;
};

export type AdminSettlementPage = {
  items: AdminSettlement[];
  total: number;
  page: number;
  pageSize: number;
  agents: { agentId: string; name: string; level: number }[];
  pending: { agents: number; amountCents: number; commissions: number };
};

export function adminSettlements(params: { page?: number; limit?: number; status?: string } = {}) {
  const search = new URLSearchParams();
  search.set("page", String(params.page ?? 1));
  search.set("limit", String(params.limit ?? 20));
  if (params.status) search.set("status", params.status);
  return localAdminRequest<AdminSettlementPage>(`/api/admin/settlements?${search.toString()}`);
}

export function adminCreateSettlement(data: {
  agentId: string;
  periodStart: string;
  periodEnd: string;
  remark?: string;
}) {
  return localAdminRequest<AdminSettlement>("/api/admin/settlements", {
    method: "POST",
    body: data,
  });
}

export function adminMarkSettlementPaid(id: number) {
  return localAdminRequest<AdminSettlement>("/api/admin/settlements", {
    method: "PATCH",
    body: { id },
  });
}

export type AdminWithdrawal = {
  id: number;
  agentId: string;
  agentName: string;
  amountCents: number;
  channel: string;
  account: string;
  status: string;
  remark: string;
  auditRemark: string;
  auditBy: string;
  createTime: number;
  paidTime: number;
};

export type AdminWithdrawalPage = {
  items: AdminWithdrawal[];
  total: number;
  page: number;
  pageSize: number;
};

export function adminWithdrawals(params: { page?: number; limit?: number; status?: string } = {}) {
  const search = new URLSearchParams();
  search.set("page", String(params.page ?? 1));
  search.set("limit", String(params.limit ?? 20));
  if (params.status) search.set("status", params.status);
  return localAdminRequest<AdminWithdrawalPage>(`/api/admin/withdrawals?${search.toString()}`);
}

export function adminReviewWithdrawal(data: {
  id: number;
  action: "approve" | "reject" | "paid";
  remark?: string;
}) {
  return localAdminRequest<{ id: number; status: string }>("/api/admin/withdrawals", {
    method: "PATCH",
    body: data,
  });
}

export function adminAgentSites() {
  return adminRequest<AdminAgentSite[]>("/admin/agent-sites");
}

export function adminSaveAgentSite(data: Record<string, unknown>, id = 0) {
  return adminRequest<{ id: number }>(id > 0 ? `/admin/agent-sites/${id}` : "/admin/agent-sites", {
    method: id > 0 ? "PUT" : "POST",
    body: data,
  });
}

export function adminDeleteAgentSite(id: number) {
  return adminRequest<unknown>(`/admin/agent-sites/${id}`, { method: "DELETE" });
}

export function adminUploadAgentSiteAsset(file: File, kind: "image" | "favicon") {
  const data = new FormData();
  data.append("file", file, file.name);
  data.append("kind", kind);
  return adminRequest<{ url: string }>("/admin/agent-sites/upload", { method: "POST", formData: data });
}

export function adminCommissions() {
  return adminRequest<AdminCommission[]>("/admin/agent-commissions");
}

export function adminOrders(params: { page?: number; limit?: number; keyword?: string; status?: string; channel?: string } = {}) {
  return adminRequest<AdminOrderPage>(`/admin/agent-orders${query(params)}`);
}

export function adminOrderSupplements(
  params: { page?: number; limit?: number; orderNo?: string; userId?: number } = {},
) {
  return localAdminRequest<AdminOrderSupplementPage>(`/api/admin/trade/supplements${query(params)}`);
}

export function adminCreateOrderSupplement(data: {
  orderNo: string;
  userId: number;
  agentId?: string;
  points: number;
  amountCents: number;
  reason: string;
}) {
  return localAdminRequest<AdminOrderSupplement>("/api/admin/trade/supplements", {
    method: "POST",
    body: data,
  });
}

/** 将 Blob 保存为本地文件（浏览器下载）。 */
export function downloadBlob(blob: Blob, filename: string): void {
  if (typeof window === "undefined") return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function fetchCsvBlob(path: string): Promise<Blob> {
  const headers: Record<string, string> = { Accept: "text/csv" };
  const token = getAdminToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetch(path, { headers, cache: "no-store" });
  } catch {
    throw new ApiError("导出失败，请检查网络", 0, 0);
  }

  if (!response.ok) {
    const json = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(json?.message || `导出失败（HTTP ${response.status}）`, response.status, response.status);
  }

  return response.blob();
}

/** 拉取源站订单并生成对账 CSV（浏览器触发下载）。 */
export function adminExportOrders(
  params: { keyword?: string; status?: string; channel?: string; ids?: string[] } = {},
): Promise<Blob> {
  const ids = params.ids?.length ? params.ids.join(",") : undefined;
  return fetchCsvBlob(
    `/api/admin/trade/orders/export${query({
      keyword: params.keyword,
      status: params.status,
      channel: params.channel,
      ids,
    })}`,
  );
}

export function adminExportUsers(
  params: { keyword?: string; agentId?: number; ids?: number[] } = {},
): Promise<Blob> {
  const ids = params.ids?.length ? params.ids.join(",") : undefined;
  return fetchCsvBlob(
    `/api/admin/users/export${query({
      keyword: params.keyword,
      agent_id: params.agentId,
      ids,
    })}`,
  );
}

export function adminExportTasks(
  params: { kind: "parse" | "generation"; type?: string; ids?: number[] },
): Promise<Blob> {
  const ids = params.ids?.length ? params.ids.join(",") : undefined;
  return fetchCsvBlob(
    `/api/admin/tasks/export${query({
      kind: params.kind,
      type: params.type,
      ids,
    })}`,
  );
}

export function adminExportCards(
  params: { status?: string; ids?: number[] } = {},
): Promise<Blob> {
  const ids = params.ids?.length ? params.ids.join(",") : undefined;
  return fetchCsvBlob(`/api/admin/trade/cards/export${query({ status: params.status, ids })}`);
}

export type AdminTaskFilters = {
  status: "all" | "running" | "success" | "failed";
  keyword: string;
  days: number;
};

export type AdminUnifiedTaskPage<T> = Paged<T> & {
  scanned: number;
  sampled: number;
  truncated: boolean;
};

export function adminTasks(params: { page?: number; limit?: number; type?: string } = {}) {
  return adminRequest<Paged<ReverseTask>>(`/admin/tasks${query(params)}`);
}

export function adminUnifiedTasks<T>(params: {
  kind: "parse" | "generation";
  page?: number;
  limit?: number;
  type?: string;
  status?: AdminTaskFilters["status"];
  keyword?: string;
  days?: number;
}) {
  return localAdminRequest<AdminUnifiedTaskPage<T>>(`/api/admin/tasks/unified${query(params)}`);
}

export type AdminRetryRequest = {
  id: number;
  taskId: number;
  kind: string;
  status: string;
  agentId: string;
  platform: string;
  taskType: string;
  sourceUrl: string;
  errorMessage: string;
  remark: string;
  requestedBy: string;
  handledBy: string;
  handledAt: string | null;
  createTime: string;
  updateTime: string;
};

export type AdminRetryRequestPage = Paged<AdminRetryRequest> & { pending: number };

export function adminTaskRetryRequests(
  params: { status?: string; page?: number; limit?: number } = {},
) {
  return localAdminRequest<AdminRetryRequestPage>(
    `/api/admin/tasks/retry-requests${query(params)}`,
  );
}

export function adminCreateTaskRetryRequest(body: {
  taskId: number;
  platform?: string;
  taskType?: string;
  sourceUrl?: string;
  errorMessage?: string;
  remark?: string;
}) {
  return localAdminRequest<{ item: AdminRetryRequest; duplicated: boolean }>(
    "/api/admin/tasks/retry-requests",
    { method: "POST", body },
  );
}

export function adminHandleTaskRetryRequest(
  id: number,
  body: { status: "done" | "cancelled"; remark?: string },
) {
  return localAdminRequest<AdminRetryRequest>(`/api/admin/tasks/retry-requests/${id}`, {
    method: "PATCH",
    body,
  });
}

export function adminTaskDetail(id: number) {
  return adminRequest<AdminTaskDetail>(`/admin/task-detail/${id}`);
}

export function adminGenerationRecords(params: { page?: number; limit?: number; type?: string } = {}) {
  return adminRequest<Paged<AdminGenerationRecord>>(`/generation/records${query(params)}`);
}

export function adminGenerationDetail(id: number) {
  return adminRequest<AdminGenerationRecord>(`/generation/records/${id}${query({ store_assets: 0 })}`);
}

export function adminGenerationStatus(type: string, taskId: string) {
  return adminRequest<unknown>(`/generation/status${query({ type, task_id: taskId })}`);
}

export function adminSyncGeneration(limit = 50) {
  return adminRequest<{ updated?: number; failed?: number }>("/generation/sync", { method: "POST", body: { limit } });
}

export function adminDeleteGeneration(id: number) {
  return adminRequest<unknown>(`/generation/records/${id}`, { method: "DELETE" });
}

/* -------------------------------------------------------------------------- */
/*                        ADM-23 主题灰度与回滚                               */
/* -------------------------------------------------------------------------- */

export type AdminThemeTokens = {
  primaryColor: string;
  secondaryColor: string;
  gradientStart: string;
  gradientEnd: string;
  pageBg: string;
  radius: string;
};

export type AdminThemeVersion = {
  id: number;
  name: string;
  version: number;
  status: string;
  rolloutPercent: number;
  targetAgentIds: string[];
  tokens: AdminThemeTokens;
  note: string;
  createdBy: string;
  publishedBy: string;
  publishedAt: string;
  rolledBackAt: string;
  createTime: string;
  updateTime: string;
};

export type AdminThemeInput = {
  name: string;
  note: string;
  rolloutPercent: number;
  targetAgentIds: string[];
  tokens: AdminThemeTokens;
};

export function adminThemes() {
  return localAdminRequest<{ items: AdminThemeVersion[] }>("/api/admin/themes");
}

export function adminCreateTheme(data: AdminThemeInput) {
  return localAdminRequest<AdminThemeVersion>("/api/admin/themes", { method: "POST", body: data });
}

export function adminUpdateTheme(id: number, data: Partial<AdminThemeInput>) {
  return localAdminRequest<AdminThemeVersion>(`/api/admin/themes/${id}`, {
    method: "PATCH",
    body: { action: "update", ...data },
  });
}

export function adminPublishTheme(id: number) {
  return localAdminRequest<AdminThemeVersion>(`/api/admin/themes/${id}`, {
    method: "PATCH",
    body: { action: "publish" },
  });
}

export function adminRollbackTheme(id: number) {
  return localAdminRequest<AdminThemeVersion>(`/api/admin/themes/${id}`, {
    method: "PATCH",
    body: { action: "rollback" },
  });
}

export function adminDeleteTheme(id: number) {
  return localAdminRequest<{ id: number }>(`/api/admin/themes/${id}`, { method: "DELETE" });
}

/* -------------------------------------------------------------------------- */
/*                         ARC-02 多租户域名与品牌                            */
/* -------------------------------------------------------------------------- */

export type AdminTenantDomain = {
  id: number;
  host: string;
  agentId: string;
  brandName: string;
  browserTitle: string;
  logoUrl: string;
  status: number;
  verified: boolean;
  isPrimary: boolean;
  remark: string;
  createdBy: string;
  createTime: string;
  updateTime: string;
};

export type AdminTenantDomainInput = {
  host: string;
  agentId: string;
  brandName: string;
  browserTitle: string;
  logoUrl: string;
  status: number;
  verified: boolean;
  isPrimary: boolean;
  remark: string;
};

export function adminTenantDomains() {
  return localAdminRequest<{ items: AdminTenantDomain[] }>("/api/admin/tenant-domains");
}

export function adminCreateTenantDomain(data: AdminTenantDomainInput) {
  return localAdminRequest<AdminTenantDomain>("/api/admin/tenant-domains", {
    method: "POST",
    body: data,
  });
}

export function adminUpdateTenantDomain(id: number, data: Partial<AdminTenantDomainInput>) {
  return localAdminRequest<AdminTenantDomain>(`/api/admin/tenant-domains/${id}`, {
    method: "PATCH",
    body: data,
  });
}

export function adminDeleteTenantDomain(id: number) {
  return localAdminRequest<{ id: number }>(`/api/admin/tenant-domains/${id}`, { method: "DELETE" });
}

/* -------------------------------------------------------------------------- */
/*                        BE-01 开放 API 与 Webhook                           */
/* -------------------------------------------------------------------------- */

export type AdminApiClient = {
  id: number;
  name: string;
  userId: number | null;
  ownerUsername: string;
  ownerNickname: string;
  keyPrefix: string;
  scopes: string[];
  rateLimitPerMin: number;
  status: string;
  remark: string;
  createdBy: string;
  requestCount: number;
  lastUsedAt: string;
  createTime: string;
};

export function adminOpenApiClients() {
  return localAdminRequest<{ items: AdminApiClient[]; scopes: string[]; ownerScopes?: string[] }>(
    "/api/admin/open-api/clients",
  );
}

export function adminCreateApiClient(data: {
  name: string;
  userId?: number | null;
  scopes: string[];
  rateLimitPerMin: number;
  remark: string;
}) {
  return localAdminRequest<{ client: AdminApiClient; secret: string }>("/api/admin/open-api/clients", {
    method: "POST",
    body: data,
  });
}

export function adminUpdateApiClient(
  id: number,
  data: Partial<{
    name: string;
    userId: number | null;
    scopes: string[];
    rateLimitPerMin: number;
    status: string;
    remark: string;
  }>,
) {
  return localAdminRequest<AdminApiClient>(`/api/admin/open-api/clients/${id}`, {
    method: "PATCH",
    body: data,
  });
}

export function adminDeleteApiClient(id: number) {
  return localAdminRequest<{ id: number }>(`/api/admin/open-api/clients/${id}`, { method: "DELETE" });
}

export type AdminWebhookEndpoint = {
  id: number;
  name: string;
  url: string;
  events: string[];
  status: string;
  hasSecret: boolean;
  failureCount: number;
  lastStatus: string;
  lastMessage: string;
  lastTriggeredAt: string;
  createdBy: string;
  createTime: string;
};

export function adminWebhooks() {
  return localAdminRequest<{ items: AdminWebhookEndpoint[]; events: string[] }>(
    "/api/admin/open-api/webhooks",
  );
}

export function adminCreateWebhook(data: { name: string; url: string; secret: string; events: string[] }) {
  return localAdminRequest<AdminWebhookEndpoint>("/api/admin/open-api/webhooks", {
    method: "POST",
    body: data,
  });
}

export function adminUpdateWebhook(
  id: number,
  data: Partial<{ name: string; url: string; secret: string; events: string[]; status: string }>,
) {
  return localAdminRequest<AdminWebhookEndpoint>(`/api/admin/open-api/webhooks/${id}`, {
    method: "PATCH",
    body: data,
  });
}

export function adminDeleteWebhook(id: number) {
  return localAdminRequest<{ id: number }>(`/api/admin/open-api/webhooks/${id}`, { method: "DELETE" });
}

export type AdminApiRequestLog = {
  id: number;
  clientId: number;
  method: string;
  path: string;
  statusCode: number;
  latencyMs: number;
  ip: string;
  message: string;
  methodKey?: string;
  apiConfigId?: number | null;
  apiConfigProvider?: string;
  apiConfigName?: string;
  apiVendor?: string;
  createTime: string;
};

export type AdminWebhookDelivery = {
  id: number;
  endpointId: number;
  event: string;
  status: string;
  attempts: number;
  responseStatus: number;
  message: string;
  durationMs: number;
  createTime: string;
};

export type AdminOpenApiLogPage = {
  items: AdminApiRequestLog[];
  total: number;
  page: number;
  pageSize: number;
  deliveries: AdminWebhookDelivery[];
};

export function adminOpenApiLogs(
  params: {
    client_id?: number;
    method_key?: string;
    api_config_id?: number;
    days?: number;
    page?: number;
    limit?: number;
  } = {},
) {
  return localAdminRequest<AdminOpenApiLogPage>(`/api/admin/open-api/logs${query(params)}`);
}

export type AdminPaymentChannelConfig = {
  channel: "alipay" | "wechat";
  enabled: boolean;
  app_id: string;
  has_private_key: boolean;
  public_key: string;
  gateway: string;
  notify_url: string;
  return_url: string;
  products: ("qr" | "page")[];
  updated_by: string;
  update_time: string;
};

export type AdminPaymentConfig = {
  channels: AdminPaymentChannelConfig[];
  secret_key_configured: boolean;
  gateways: { production: string; sandbox: string };
};

export type AdminPaymentConfigInput = {
  channel: "alipay";
  enabled: boolean;
  app_id: string;
  /** 留空表示沿用已保存的私钥 */
  private_key?: string;
  public_key: string;
  gateway: string;
  notify_url: string;
  return_url: string;
  products: ("qr" | "page")[];
};

export function adminPaymentConfig() {
  return localAdminRequest<AdminPaymentConfig>("/api/admin/payment-config");
}

export function adminSavePaymentConfig(data: AdminPaymentConfigInput) {
  return localAdminRequest<AdminPaymentChannelConfig>("/api/admin/payment-config", {
    method: "PUT",
    body: data,
  });
}

