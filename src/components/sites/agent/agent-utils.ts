import type {
  AgentCommission,
  AgentOverview,
  AgentTeammate,
  AgentWithdrawal,
} from "@/lib/api";

export type AgentListResult<T> = {
  list: T[];
  total: number;
  page: number;
  totalPages: number;
};

export type OverviewView = {
  code: string;
  name: string;
  level: number;
  status: number;
  directRate: number;
  subRate: number;
  parentName: string;
  teamCount: number;
  directCount: number;
  subCount: number;
  totalCommission: number;
  pendingCommission: number;
  availableCommission: number;
  withdrawnAmount: number;
  monthCommission: number;
  recentTeam: AgentTeammate[];
  recentCommissions: AgentCommission[];
};

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function pickString(source: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return "";
}

export function pickNumber(source: Record<string, unknown>, keys: string[]): number {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return 0;
}

function pickArray<T>(source: Record<string, unknown>, keys: string[]): T[] {
  for (const key of keys) {
    const value = source[key];
    if (Array.isArray(value)) return value as T[];
  }
  return [];
}

/** 金额单位为分，与后台接口保持一致 */
export function formatMoney(value: number): string {
  return `¥${(value / 100).toFixed(2)}`;
}

export function formatRate(value: number): string {
  return `${Number(value || 0).toFixed(2)}%`;
}

export function agentLevelLabel(level: number): string {
  if (level === 2) return "二级代理";
  if (level === 1) return "一级代理";
  return "代理";
}

export function teammateStatus(status?: number): { label: string; tone: string } {
  return Number(status) === 1
    ? { label: "正常", tone: "bg-success-soft text-success" }
    : { label: "已停用", tone: "bg-danger-soft text-danger" };
}

export function commissionStatusMeta(status?: string): { label: string; tone: string } {
  if (status === "paid" || status === "settled" || status === "success") {
    return { label: "已结算", tone: "bg-success-soft text-success" };
  }
  if (status === "failed" || status === "invalid" || status === "rejected") {
    return { label: "无效", tone: "bg-danger-soft text-danger" };
  }
  return { label: "待结算", tone: "bg-warning-soft text-warning" };
}

export function withdrawalStatusMeta(status?: string): { label: string; tone: string } {
  if (status === "paid" || status === "success") {
    return { label: "已打款", tone: "bg-success-soft text-success" };
  }
  if (status === "rejected" || status === "failed") {
    return { label: "已驳回", tone: "bg-danger-soft text-danger" };
  }
  if (status === "processing") {
    return { label: "处理中", tone: "bg-info-soft text-info" };
  }
  return { label: "审核中", tone: "bg-warning-soft text-warning" };
}

export function withdrawalChannelLabel(channel: string): string {
  if (channel === "wechat") return "微信";
  if (channel === "alipay") return "支付宝";
  if (channel === "bank") return "银行卡";
  return channel || "默认渠道";
}

export function normalizeOverview(raw: AgentOverview): OverviewView {
  const root = asRecord(raw);
  const agent = asRecord(root.agent ?? root.info ?? root.profile ?? {});
  const stats = asRecord(root.stats ?? root.summary ?? root.overview ?? {});
  const source: Record<string, unknown> = { ...root, ...stats };
  const recentTeam = pickArray<AgentTeammate>(root, ["recent_team", "team", "teammates", "children"]);
  const recentCommissions = pickArray<AgentCommission>(root, [
    "recent_commissions",
    "commissions",
    "commission_list",
  ]);

  const pickText = (keys: string[]) => pickString(agent, keys) || pickString(source, keys);
  const pickCount = (keys: string[], fallback = 0) => {
    const value = pickNumber(agent, keys) || pickNumber(source, keys);
    return value || fallback;
  };

  return {
    code: pickText(["agent_code", "code", "promotion_code"]),
    name: pickText(["name", "agent_name", "nickname", "username"]),
    level: pickCount(["level", "agent_level"]),
    status: pickCount(["status"], 1),
    directRate: pickCount(["direct_commission_rate", "commission_rate", "rate"]),
    subRate: pickCount(["sub_commission_rate", "second_commission_rate"]),
    parentName: pickText(["parent_name", "parent_agent_name", "inviter_name"]),
    teamCount: pickCount(["team_count", "team_total", "total_team"], recentTeam.length),
    directCount: pickCount(["direct_count", "level1_count", "first_level_count"]),
    subCount: pickCount(["sub_count", "level2_count", "second_level_count"]),
    totalCommission: pickCount(["total_commission", "total_commission_amount", "commission_total"]),
    pendingCommission: pickCount(["pending_commission", "pending_commission_amount", "unsettled_commission"]),
    availableCommission: pickCount([
      "available_commission",
      "withdrawable_commission",
      "available_amount",
      "balance",
    ]),
    withdrawnAmount: pickCount(["withdrawn_amount", "withdrawn_commission", "total_withdrawn"]),
    monthCommission: pickCount(["month_commission", "monthly_commission", "current_month_commission"]),
    recentTeam,
    recentCommissions,
  };
}

export function normalizePage<T>(raw: unknown, keys: string[]): AgentListResult<T> {
  const root = asRecord(raw);
  const list = pickArray<T>(root, keys);
  const total = pickNumber(root, ["total", "count"]) || list.length;
  const page = pickNumber(root, ["page", "current_page"]) || 1;
  const totalPages =
    pickNumber(root, ["total_pages", "last_page", "pages"]) || Math.max(1, Math.ceil(total / 10));
  return { list, total, page, totalPages };
}

export function normalizeTeamPage(raw: unknown): AgentListResult<AgentTeammate> {
  return normalizePage<AgentTeammate>(raw, ["list", "team", "agents", "children"]);
}

export function normalizeCommissionPage(raw: unknown): AgentListResult<AgentCommission> {
  return normalizePage<AgentCommission>(raw, ["list", "commissions", "records"]);
}

export function normalizeWithdrawalPage(raw: unknown): AgentListResult<AgentWithdrawal> {
  return normalizePage<AgentWithdrawal>(raw, ["list", "withdrawals", "records"]);
}
