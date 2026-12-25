import { and, asc, count, desc, eq, notInArray, sql } from "drizzle-orm";

import {
  agentCommissions,
  agentProfiles,
  agentSites,
  agentWithdrawals,
  db,
} from "@/server/db";
import { recordAudit } from "@/server/audit";
import { remoteAdminRequest } from "@/server/remote-admin";

export type RemoteAgent = {
  id?: number;
  agent_code?: string;
  username?: string;
  name?: string;
  contact_name?: string;
  mobile?: string;
  wechat?: string;
  commission_rate?: number;
  status?: number;
};

type RemoteAgentSite = {
  id?: number;
  agent_id?: number;
  domain?: string;
  brand_name?: string;
  logo_text?: string;
  logo_url?: string;
  browser_title?: string;
  favicon_url?: string;
  brand_subtitle?: string;
  footer_name?: string;
  customer_service_wechat?: string;
  customer_service_qrcode?: string;
  status?: number;
};

type RemoteCommission = {
  id?: number;
  agent_id?: number;
  user_id?: number;
  user_username?: string;
  order_no?: string;
  amount?: number;
  commission?: number;
  commission_amount?: number;
  rate?: number;
  commission_rate?: number;
  status?: string;
  create_time?: number;
};

export type AgentNode = {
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

export type AgentTree = {
  items: AgentNode[];
  total: number;
  remoteCount: number;
  scopedAgentId: string;
  error: string;
};

const WITHDRAW_STATUS = new Set(["pending", "approved", "rejected", "paid"]);

function toBp(percent: unknown): number {
  const value = Number(percent ?? 0);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 100);
}

function toCents(value: unknown): number {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) ? Math.round(amount) : 0;
}

function normalizeCommissionStatus(raw: unknown): "pending" | "settled" | "void" {
  const value = String(raw ?? "").toLowerCase();
  if (["settled", "paid", "success", "completed"].includes(value)) return "settled";
  if (["failed", "canceled", "cancelled", "invalid", "refunded"].includes(value)) return "void";
  return "pending";
}

function fromSeconds(value: unknown): Date | null {
  const seconds = Number(value ?? 0);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return new Date(seconds < 1e12 ? seconds * 1000 : seconds);
}

function percent(bp: number): number {
  return Math.round(bp) / 100;
}

/** 从源站同步代理主数据，保留本地层级与二级分佣比例。 */
async function refreshAgentProfiles(request: Request): Promise<RemoteAgent[]> {
  const remote = (await remoteAdminRequest<RemoteAgent[]>(request, "/admin/agents")) ?? [];
  const now = new Date();

  for (const agent of remote) {
    const agentId = String(agent.id ?? "");
    if (!agentId || Number(agentId) <= 0) continue;
    await db
      .insert(agentProfiles)
      .values({
        agentId,
        username: agent.username ?? "",
        name: agent.name || agent.contact_name || agent.username || `代理 #${agentId}`,
        agentCode: agent.agent_code ?? "",
        directRateBp: toBp(agent.commission_rate),
        status: Number(agent.status ?? 1),
        syncTime: now,
      })
      .onConflictDoUpdate({
        target: agentProfiles.agentId,
        set: {
          username: agent.username ?? "",
          name: agent.name || agent.contact_name || agent.username || `代理 #${agentId}`,
          agentCode: agent.agent_code ?? "",
          directRateBp: toBp(agent.commission_rate),
          status: Number(agent.status ?? 1),
          syncTime: now,
          updateTime: now,
        },
      });
  }

  return remote;
}

export async function listAgentTree(
  request: Request,
  options: { scopedAgentId?: number; allowRemoteSync?: boolean } = {},
): Promise<AgentTree> {
  let remoteCount = 0;
  let error = "";

  if (options.allowRemoteSync !== false) {
    try {
      remoteCount = (await refreshAgentProfiles(request)).length;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "源站代理数据获取失败";
    }
  }

  const rows = await db.select().from(agentProfiles).orderBy(asc(agentProfiles.agentId));
  const childCount = new Map<string, number>();
  for (const row of rows) {
    if (!row.parentAgentId) continue;
    childCount.set(row.parentAgentId, (childCount.get(row.parentAgentId) ?? 0) + 1);
  }

  const scoped = options.scopedAgentId && options.scopedAgentId > 0 ? String(options.scopedAgentId) : "";
  const visible = scoped
    ? rows.filter((row) => row.agentId === scoped || row.parentAgentId === scoped)
    : rows;

  const items: AgentNode[] = visible.map((row) => ({
    agentId: row.agentId,
    username: row.username,
    name: row.name,
    agentCode: row.agentCode,
    parentAgentId: row.parentAgentId ?? "",
    level: row.parentAgentId ? 2 : 1,
    directRate: percent(row.directRateBp),
    subRate: percent(row.subRateBp),
    status: row.status,
    children: childCount.get(row.agentId) ?? 0,
  }));

  return {
    items,
    total: rows.length,
    remoteCount,
    scopedAgentId: scoped,
    error,
  };
}

export async function updateAgentRelation(
  request: Request,
  adminId: string,
  input: { agentId: string; parentAgentId: string; subRate: number },
  options: { scopeParentAgentId?: string } = {},
): Promise<AgentNode> {
  await refreshAgentProfiles(request).catch(() => undefined);

  const rows = await db.select().from(agentProfiles);
  const byId = new Map(rows.map((row) => [row.agentId, row]));
  const current = byId.get(input.agentId);
  if (!current) throw new Error("代理不存在，请先同步源站代理数据");

  const parentId = input.parentAgentId.trim();
  if (parentId && parentId === input.agentId) throw new Error("不能把代理设置为自己的上级");

  const scope = options.scopeParentAgentId;
  if (scope) {
    if (input.agentId === scope) throw new Error("不能调整自己的代理层级");
    const bindToSelf = parentId === scope;
    const unbindFromSelf = parentId === "" && current.parentAgentId === scope;
    if (!bindToSelf && !unbindFromSelf) throw new Error("只能管理自己名下的二级代理");
    if (bindToSelf && current.parentAgentId && current.parentAgentId !== scope) {
      throw new Error("该代理已归属其他上级");
    }
  }

  if (parentId) {
    const parent = byId.get(parentId);
    if (!parent) throw new Error("上级代理不存在");
    if (parent.parentAgentId) throw new Error("仅支持两级代理，上级代理不能再有上级");
    const hasChildren = rows.some((row) => row.parentAgentId === input.agentId);
    if (hasChildren) throw new Error("该代理名下已有二级代理，不能再挂到其他代理下");
  }

  const subRateBp = Math.min(10000, Math.max(0, toBp(input.subRate)));
  const now = new Date();
  const before = {
    parentAgentId: current.parentAgentId,
    subRate: percent(current.subRateBp),
  };

  await db
    .update(agentProfiles)
    .set({
      parentAgentId: parentId || null,
      level: parentId ? 2 : 1,
      subRateBp,
      updateBy: adminId,
      updateTime: now,
    })
    .where(eq(agentProfiles.agentId, input.agentId));

  await recordAudit({
    adminId,
    action: "agent.relation.update",
    targetType: "agent",
    targetId: input.agentId,
    before,
    after: { parentAgentId: parentId, subRate: percent(subRateBp) },
  });

  return {
    agentId: current.agentId,
    username: current.username,
    name: current.name,
    agentCode: current.agentCode,
    parentAgentId: parentId,
    level: parentId ? 2 : 1,
    directRate: percent(current.directRateBp),
    subRate: percent(subRateBp),
    status: current.status,
    children: rows.filter((row) => row.parentAgentId === current.agentId).length,
  };
}

export async function bindSubAgent(
  adminId: string,
  parentAgentId: string,
  input: { username: string; subRate?: number },
) {
  const parent = (await db
    .select()
    .from(agentProfiles)
    .where(eq(agentProfiles.agentId, parentAgentId))
    .limit(1))[0];
  if (!parent) throw new Error("代理档案不存在，请联系管理员同步代理数据");
  if (parent.parentAgentId) throw new Error("二级代理不能再发展下级代理");

  const username = input.username.trim().toLowerCase();
  if (!username) throw new Error("请填写下级代理账号");
  const target = (await db
    .select()
    .from(agentProfiles)
    .where(sql`lower(${agentProfiles.username}) = ${username}`)
    .limit(1))[0];
  if (!target) throw new Error("未找到该代理账号，请确认已在平台开通代理");
  if (target.agentId === parentAgentId) throw new Error("不能把自己添加为下级");
  if (target.parentAgentId) throw new Error("该代理已有上级代理");
  if (target.status !== 1) throw new Error("该代理已停用");

  const now = new Date();
  const subRateBp = Math.min(10000, Math.max(0, toBp(input.subRate ?? percent(parent.subRateBp))));

  await db
    .update(agentProfiles)
    .set({ parentAgentId, level: 2, updateTime: now })
    .where(eq(agentProfiles.agentId, target.agentId));

  await db
    .update(agentProfiles)
    .set({ subRateBp, updateBy: adminId, updateTime: now })
    .where(eq(agentProfiles.agentId, parentAgentId));

  await recordAudit({
    adminId,
    action: "agent.team.bind",
    targetType: "agent",
    targetId: target.agentId,
    after: { parentAgentId, subRate: percent(subRateBp) },
  });

  return {
    id: Number(target.agentId),
    agent_id: Number(target.agentId),
    username: target.username,
    name: target.name,
    agent_code: target.agentCode,
    level: 2,
    commission_rate: percent(target.directRateBp),
    status: target.status,
    create_time: seconds(target.createTime),
  };
}

export async function resolveAgentByUsername(username: string) {
  const value = username.trim().toLowerCase();
  if (!value) return null;
  const rows = await db
    .select()
    .from(agentProfiles)
    .where(sql`lower(${agentProfiles.username}) = ${value}`)
    .limit(1);
  return rows[0] ?? null;
}

export async function syncAgentBusinessData(request: Request) {
  const now = new Date();
  let commissionCount = 0;
  let siteCount = 0;
  const errors: string[] = [];

  try {
    const remote = (await remoteAdminRequest<RemoteCommission[]>(
      request,
      "/admin/agent-commissions",
    )) ?? [];

    for (const item of remote) {
      const remoteId = Number(item.id ?? 0);
      const agentId = String(item.agent_id ?? "");
      if (!remoteId || !agentId) continue;

      await db
        .insert(agentCommissions)
        .values({
          remoteKey: `direct:${remoteId}`,
          agentId,
          userId: String(item.user_id ?? ""),
          userUsername: item.user_username ?? "",
          orderNo: item.order_no ?? "",
          amountCents: toCents(item.amount),
          commissionCents: toCents(item.commission_amount ?? item.commission),
          rateBp: toBp(item.commission_rate ?? item.rate),
          kind: "direct",
          status: normalizeCommissionStatus(item.status),
          commissionTime: fromSeconds(item.create_time),
          syncTime: now,
        })
        .onConflictDoUpdate({
          target: agentCommissions.remoteKey,
          set: {
            agentId,
            userId: String(item.user_id ?? ""),
            userUsername: item.user_username ?? "",
            orderNo: item.order_no ?? "",
            amountCents: toCents(item.amount),
            commissionCents: toCents(item.commission_amount ?? item.commission),
            rateBp: toBp(item.commission_rate ?? item.rate),
            status: sql`case when ${agentCommissions.status} = 'settled' then 'settled' else ${normalizeCommissionStatus(item.status)} end`,
            commissionTime: fromSeconds(item.create_time),
            syncTime: now,
          },
        });
      commissionCount += 1;
    }
  } catch (cause) {
    errors.push(cause instanceof Error ? cause.message : "源站佣金数据获取失败");
  }

  try {
    const sites = (await remoteAdminRequest<RemoteAgentSite[]>(request, "/admin/agent-sites")) ?? [];
    for (const site of sites) {
      const agentId = String(site.agent_id ?? "");
      if (!agentId) continue;
      const values = {
        agentId,
        domain: site.domain ?? "",
        brandName: site.brand_name ?? "",
        logoText: site.logo_text ?? "",
        logoUrl: site.logo_url ?? "",
        browserTitle: site.browser_title ?? "",
        faviconUrl: site.favicon_url ?? "",
        brandSubtitle: site.brand_subtitle ?? "",
        footerName: site.footer_name ?? "",
        serviceWechat: site.customer_service_wechat ?? "",
        serviceQrcode: site.customer_service_qrcode ?? "",
        status: Number(site.status ?? 1),
        syncTime: now,
      };
      await db
        .insert(agentSites)
        .values(values)
        .onConflictDoUpdate({
          target: agentSites.agentId,
          set: { ...values, updateTime: now },
        });
      siteCount += 1;
    }
  } catch (cause) {
    errors.push(cause instanceof Error ? cause.message : "源站贴牌站点获取失败");
  }

  const subCount = await rebuildSubCommissions();

  return { commissionCount, subCount, siteCount, errors };
}

/** 依据本地两级关系生成二级分佣，已结算记录保持 settled。 */
async function rebuildSubCommissions(): Promise<number> {
  const profiles = await db.select().from(agentProfiles);
  const byId = new Map(profiles.map((row) => [row.agentId, row]));
  const directs = await db
    .select()
    .from(agentCommissions)
    .where(eq(agentCommissions.kind, "direct"));

  const now = new Date();
  const keys: string[] = [];
  let created = 0;

  for (const item of directs) {
    const parentId = byId.get(item.agentId)?.parentAgentId;
    const parent = parentId ? byId.get(parentId) : undefined;
    if (!parent || parent.subRateBp <= 0) continue;

    const remoteId = item.remoteKey.replace("direct:", "");
    const key = `sub:${remoteId}`;
    keys.push(key);
    const commissionCents = Math.round((item.commissionCents * parent.subRateBp) / 10000);

    await db
      .insert(agentCommissions)
      .values({
        remoteKey: key,
        agentId: parent.agentId,
        userId: item.userId,
        userUsername: item.userUsername,
        orderNo: item.orderNo,
        amountCents: item.amountCents,
        commissionCents,
        rateBp: parent.subRateBp,
        kind: "sub",
        sourceAgentId: item.agentId,
        status: item.status,
        commissionTime: item.commissionTime,
        syncTime: now,
      })
      .onConflictDoUpdate({
        target: agentCommissions.remoteKey,
        set: {
          agentId: parent.agentId,
          commissionCents,
          rateBp: parent.subRateBp,
          sourceAgentId: item.agentId,
          status: sql`case when ${agentCommissions.status} = 'settled' then 'settled' else ${item.status} end`,
          syncTime: now,
        },
      });
    created += 1;
  }

  if (keys.length > 0) {
    await db
      .delete(agentCommissions)
      .where(
        and(
          eq(agentCommissions.kind, "sub"),
          notInArray(agentCommissions.remoteKey, keys),
        ),
      );
  } else {
    await db.delete(agentCommissions).where(eq(agentCommissions.kind, "sub"));
  }

  return created;
}

async function agentSummary(agentId: string) {
  const [totals] = await db
    .select({
      orders: count(),
      total: sql<number>`coalesce(sum(${agentCommissions.commissionCents}), 0)::bigint`,
      pending: sql<number>`coalesce(sum(case when ${agentCommissions.status} <> 'settled' then ${agentCommissions.commissionCents} else 0 end), 0)::bigint`,
      settled: sql<number>`coalesce(sum(case when ${agentCommissions.status} = 'settled' then ${agentCommissions.commissionCents} else 0 end), 0)::bigint`,
    })
    .from(agentCommissions)
    .where(eq(agentCommissions.agentId, agentId));

  const [withdrawn] = await db
    .select({
      paid: sql<number>`coalesce(sum(case when ${agentWithdrawals.status} = 'paid' then ${agentWithdrawals.amountCents} else 0 end), 0)::bigint`,
      frozen: sql<number>`coalesce(sum(case when ${agentWithdrawals.status} in ('pending','approved') then ${agentWithdrawals.amountCents} else 0 end), 0)::bigint`,
    })
    .from(agentWithdrawals)
    .where(eq(agentWithdrawals.agentId, agentId));

  const pendingCents = Number(totals?.pending ?? 0);
  const frozenCents = Number(withdrawn?.frozen ?? 0);

  return {
    orders: Number(totals?.orders ?? 0),
    totalCommissionCents: Number(totals?.total ?? 0),
    pendingCommissionCents: pendingCents,
    settledCommissionCents: Number(totals?.settled ?? 0),
    withdrawnCents: Number(withdrawn?.paid ?? 0),
    frozenCents,
    availableCents: Math.max(0, pendingCents - frozenCents),
  };
}

function seconds(date: Date | null | undefined): number {
  return date ? Math.floor(date.getTime() / 1000) : 0;
}

export async function getAgentCenterOverview(agentId: string) {
  const profile = (await db.select().from(agentProfiles).where(eq(agentProfiles.agentId, agentId)).limit(1))[0];
  const summary = await agentSummary(agentId);
  const children = await db
    .select()
    .from(agentProfiles)
    .where(eq(agentProfiles.parentAgentId, agentId))
    .orderBy(desc(agentProfiles.id))
    .limit(5);
  const [team] = await db
    .select({ value: count() })
    .from(agentProfiles)
    .where(eq(agentProfiles.parentAgentId, agentId));

  const parent = profile?.parentAgentId
    ? (await db.select().from(agentProfiles).where(eq(agentProfiles.agentId, profile.parentAgentId)).limit(1))[0]
    : undefined;

  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const [month] = await db
    .select({ value: sql<number>`coalesce(sum(${agentCommissions.commissionCents}), 0)::bigint` })
    .from(agentCommissions)
    .where(
      and(
        eq(agentCommissions.agentId, agentId),
        sql`${agentCommissions.commissionTime} >= ${monthStart}`,
      ),
    );

  const recentCommissions = await db
    .select()
    .from(agentCommissions)
    .where(eq(agentCommissions.agentId, agentId))
    .orderBy(desc(agentCommissions.id))
    .limit(5);

  const days = 14;
  const since = new Date(Date.now() - (days - 1) * 86_400_000);
  const dayExpr = sql<string>`to_char(${agentCommissions.commissionTime} at time zone 'Asia/Shanghai', 'YYYY-MM-DD')`;
  const rows = await db
    .select({
      day: dayExpr,
      value: sql<number>`coalesce(sum(${agentCommissions.commissionCents}), 0)::bigint`,
    })
    .from(agentCommissions)
    .where(and(eq(agentCommissions.agentId, agentId), sql`${agentCommissions.commissionTime} >= ${since}`))
    .groupBy(dayExpr);

  const map = new Map(rows.map((row) => [row.day, Number(row.value)]));
  const trend = Array.from({ length: days }, (_, index) => {
    const date = new Date(since.getTime() + index * 86_400_000);
    const key = new Date(date.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
    return { date: key, value: map.get(key) ?? 0 };
  });

  return {
    agent: {
      agent_code: profile?.agentCode ?? "",
      name: profile?.name ?? "",
      username: profile?.username ?? "",
      level: profile?.parentAgentId ? 2 : 1,
      status: profile?.status ?? 1,
      direct_commission_rate: percent(profile?.directRateBp ?? 0),
      sub_commission_rate: percent(profile?.subRateBp ?? 0),
      parent_name: parent?.name ?? "",
    },
    stats: {
      team_count: Number(team?.value ?? 0),
      direct_count: Number(team?.value ?? 0),
      sub_count: 0,
      total_commission: summary.totalCommissionCents,
      pending_commission: summary.pendingCommissionCents,
      settled_commission: summary.settledCommissionCents,
      available_commission: summary.availableCents,
      withdrawn_amount: summary.withdrawnCents,
      frozen_amount: summary.frozenCents,
      month_commission: Number(month?.value ?? 0),
    },
    recent_team: children.map((row) => ({
      id: Number(row.agentId),
      agent_id: Number(row.agentId),
      agent_code: row.agentCode,
      username: row.username,
      name: row.name,
      level: 2,
      commission_rate: percent(row.directRateBp),
      status: row.status,
      create_time: seconds(row.createTime),
    })),
    recent_commissions: recentCommissions.map((row) => ({
      id: row.id,
      agent_id: Number(row.agentId),
      user_username: row.userUsername,
      order_no: row.orderNo,
      amount: row.amountCents,
      commission_amount: row.commissionCents,
      rate: percent(row.rateBp),
      status: row.status,
      create_time: seconds(row.commissionTime ?? row.createTime),
    })),
    trend,
  };
}

export async function listAgentTeam(agentId: string) {
  const rows = await db
    .select()
    .from(agentProfiles)
    .where(eq(agentProfiles.parentAgentId, agentId))
    .orderBy(asc(agentProfiles.agentId));
  return rows.map((row) => ({
    id: Number(row.agentId),
    agent_id: Number(row.agentId),
    username: row.username,
    name: row.name,
    agent_code: row.agentCode,
    level: 2,
    commission_rate: percent(row.directRateBp),
    status: row.status,
    create_time: seconds(row.createTime),
  }));
}

export async function listAgentCommissions(
  agentId: string,
  options: { page: number; pageSize: number; status?: string },
) {
  const page = Math.max(1, options.page);
  const pageSize = Math.min(50, Math.max(1, options.pageSize));
  const conditions = [eq(agentCommissions.agentId, agentId)];
  if (options.status && options.status !== "all") {
    conditions.push(eq(agentCommissions.status, options.status));
  }
  const where = and(...conditions);

  const [rows, totals] = await Promise.all([
    db
      .select()
      .from(agentCommissions)
      .where(where)
      .orderBy(desc(agentCommissions.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ value: count() }).from(agentCommissions).where(where),
  ]);

  return {
    list: rows.map((row) => ({
      id: row.id,
      agent_id: Number(row.agentId),
      user_username: row.userUsername,
      order_no: row.orderNo,
      amount: row.amountCents,
      commission_amount: row.commissionCents,
      rate: percent(row.rateBp),
      kind: row.kind,
      status: row.status,
      create_time: seconds(row.commissionTime ?? row.createTime),
    })),
    total: Number(totals[0]?.value ?? 0),
    page,
    pageSize,
  };
}

export async function listAgentWithdrawals(agentId: string) {
  const rows = await db
    .select()
    .from(agentWithdrawals)
    .where(eq(agentWithdrawals.agentId, agentId))
    .orderBy(desc(agentWithdrawals.id))
    .limit(50);
  return rows.map((row) => ({
    id: row.id,
    amount: row.amountCents,
    channel: row.channel,
    account: row.account,
    status: row.status,
    remark: row.remark ?? "",
    audit_remark: row.auditRemark ?? "",
    create_time: seconds(row.createTime),
    paid_time: seconds(row.paidTime),
  }));
}

export async function createAgentWithdrawal(
  agentId: string,
  input: { amountCents: number; channel: string; account: string; remark?: string },
) {
  const summary = await agentSummary(agentId);
  if (input.amountCents <= 0) throw new Error("提现金额必须大于 0");
  if (input.amountCents > summary.availableCents) throw new Error("可提现佣金不足");
  if (!input.channel.trim()) throw new Error("请选择收款方式");
  if (!input.account.trim()) throw new Error("请填写收款账号");

  const [row] = await db
    .insert(agentWithdrawals)
    .values({
      agentId,
      amountCents: input.amountCents,
      channel: input.channel.trim(),
      account: input.account.trim(),
      remark: input.remark?.trim() || null,
      status: "pending",
    })
    .returning({ id: agentWithdrawals.id });

  return { id: row?.id ?? 0 };
}

export async function getAgentSite(agentId: string) {
  const row = (await db.select().from(agentSites).where(eq(agentSites.agentId, agentId)).limit(1))[0];
  if (!row) {
    return {
      id: 0,
      agent_id: Number(agentId),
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
  }
  return {
    id: row.id,
    agent_id: Number(row.agentId),
    domain: row.domain,
    brand_name: row.brandName,
    logo_text: row.logoText,
    logo_url: row.logoUrl ?? "",
    browser_title: row.browserTitle,
    favicon_url: row.faviconUrl ?? "",
    brand_subtitle: row.brandSubtitle,
    footer_name: row.footerName,
    customer_service_wechat: row.serviceWechat,
    customer_service_qrcode: row.serviceQrcode ?? "",
    status: row.status,
  };
}

export async function updateAgentSite(
  agentId: string,
  input: {
    brandName: string;
    logoText: string;
    logoUrl: string;
    browserTitle: string;
    faviconUrl: string;
    brandSubtitle: string;
    footerName: string;
    serviceWechat: string;
    serviceQrcode: string;
  },
) {
  const now = new Date();
  const values = {
    agentId,
    brandName: input.brandName.trim(),
    logoText: input.logoText.trim(),
    logoUrl: input.logoUrl.trim(),
    browserTitle: input.browserTitle.trim(),
    faviconUrl: input.faviconUrl.trim(),
    brandSubtitle: input.brandSubtitle.trim(),
    footerName: input.footerName.trim(),
    serviceWechat: input.serviceWechat.trim(),
    serviceQrcode: input.serviceQrcode.trim(),
    status: 1,
  };
  await db
    .insert(agentSites)
    .values({ ...values, domain: "" })
    .onConflictDoUpdate({
      target: agentSites.agentId,
      set: { ...values, updateTime: now },
    });
  return getAgentSite(agentId);
}

export function normalizeWithdrawStatus(value: string): string {
  const status = value.trim().toLowerCase();
  return WITHDRAW_STATUS.has(status) ? status : "";
}
