import { and, count, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";

import {
  agentCommissions,
  agentProfiles,
  agentSettlements,
  agentWithdrawals,
  db,
} from "@/server/db";
import { recordAudit } from "@/server/audit";

function toSeconds(date: Date | null | undefined): number {
  return date ? Math.floor(date.getTime() / 1000) : 0;
}

export type SettlementView = {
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

export type WithdrawalView = {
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

async function agentNameMap(): Promise<Map<string, string>> {
  const rows = await db.select().from(agentProfiles);
  return new Map(rows.map((row) => [row.agentId, row.name || row.username || `代理 #${row.agentId}`]));
}

function settlementView(
  row: typeof agentSettlements.$inferSelect,
  names: Map<string, string>,
): SettlementView {
  return {
    id: row.id,
    agentId: row.agentId,
    agentName: names.get(row.agentId) ?? `代理 #${row.agentId}`,
    periodStart: toSeconds(row.periodStart),
    periodEnd: toSeconds(row.periodEnd),
    amountCents: row.amountCents,
    commissionCount: row.commissionCount,
    status: row.status,
    remark: row.remark ?? "",
    createdBy: row.createdBy,
    paidBy: row.paidBy ?? "",
    paidTime: toSeconds(row.paidTime),
    createTime: toSeconds(row.createTime),
  };
}

export async function listSettlements(options: {
  page: number;
  pageSize: number;
  status?: string;
}) {
  const page = Math.max(1, options.page);
  const pageSize = Math.min(50, Math.max(1, options.pageSize));
  const where =
    options.status && options.status !== "all"
      ? eq(agentSettlements.status, options.status)
      : undefined;

  const [rows, totals, names] = await Promise.all([
    db
      .select()
      .from(agentSettlements)
      .where(where)
      .orderBy(desc(agentSettlements.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ value: count() }).from(agentSettlements).where(where),
    agentNameMap(),
  ]);

  return {
    items: rows.map((row) => settlementView(row, names)),
    total: Number(totals[0]?.value ?? 0),
    page,
    pageSize,
  };
}

export async function createSettlement(
  adminId: string,
  input: {
    agentId: string;
    periodStart: Date;
    periodEnd: Date;
    remark?: string;
  },
) {
  if (!input.agentId) throw new Error("请选择代理");
  if (
    Number.isNaN(input.periodStart.getTime()) ||
    Number.isNaN(input.periodEnd.getTime()) ||
    input.periodStart >= input.periodEnd
  ) {
    throw new Error("结算周期不正确");
  }

  const rows = await db
    .select()
    .from(agentCommissions)
    .where(
      and(
        eq(agentCommissions.agentId, input.agentId),
        eq(agentCommissions.status, "pending"),
        gte(agentCommissions.commissionTime, input.periodStart),
        lte(agentCommissions.commissionTime, input.periodEnd),
      ),
    );

  if (rows.length === 0) throw new Error("该周期没有待结算佣金");

  const amountCents = rows.reduce((total, row) => total + row.commissionCents, 0);
  const ids = rows.map((row) => row.id);
  const now = new Date();

  const [created] = await db
    .insert(agentSettlements)
    .values({
      agentId: input.agentId,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      amountCents,
      commissionCount: ids.length,
      commissionIds: ids,
      status: "pending",
      remark: input.remark?.trim() || null,
      createdBy: adminId,
    })
    .returning();

  await db
    .update(agentCommissions)
    .set({ status: "settled", syncTime: now })
    .where(inArray(agentCommissions.id, ids));

  await recordAudit({
    adminId,
    action: "agent.settlement.create",
    targetType: "agent",
    targetId: input.agentId,
    after: {
      settlementId: created?.id ?? 0,
      amountCents,
      commissionCount: ids.length,
      periodStart: input.periodStart.toISOString(),
      periodEnd: input.periodEnd.toISOString(),
    },
  });

  const names = await agentNameMap();
  return created ? settlementView(created, names) : null;
}

export async function markSettlementPaid(adminId: string, id: number) {
  const row = (await db.select().from(agentSettlements).where(eq(agentSettlements.id, id)).limit(1))[0];
  if (!row) throw new Error("结算单不存在");
  if (row.status === "paid") throw new Error("结算单已打款");

  const now = new Date();
  const [updated] = await db
    .update(agentSettlements)
    .set({ status: "paid", paidBy: adminId, paidTime: now, updateTime: now })
    .where(eq(agentSettlements.id, id))
    .returning();

  await recordAudit({
    adminId,
    action: "agent.settlement.paid",
    targetType: "agent",
    targetId: row.agentId,
    before: { status: row.status },
    after: { settlementId: id, status: "paid", amountCents: row.amountCents },
  });

  const names = await agentNameMap();
  return updated ? settlementView(updated, names) : null;
}

export async function listWithdrawals(options: { page: number; pageSize: number; status?: string }) {
  const page = Math.max(1, options.page);
  const pageSize = Math.min(50, Math.max(1, options.pageSize));
  const where =
    options.status && options.status !== "all"
      ? eq(agentWithdrawals.status, options.status)
      : undefined;

  const [rows, totals, names] = await Promise.all([
    db
      .select()
      .from(agentWithdrawals)
      .where(where)
      .orderBy(desc(agentWithdrawals.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ value: count() }).from(agentWithdrawals).where(where),
    agentNameMap(),
  ]);

  const items: WithdrawalView[] = rows.map((row) => ({
    id: row.id,
    agentId: row.agentId,
    agentName: names.get(row.agentId) ?? `代理 #${row.agentId}`,
    amountCents: row.amountCents,
    channel: row.channel,
    account: row.account,
    status: row.status,
    remark: row.remark ?? "",
    auditRemark: row.auditRemark ?? "",
    auditBy: row.auditBy ?? "",
    createTime: toSeconds(row.createTime),
    paidTime: toSeconds(row.paidTime),
  }));

  return { items, total: Number(totals[0]?.value ?? 0), page, pageSize };
}

const WITHDRAW_ACTIONS = new Set(["approve", "reject", "paid"]);

export async function reviewWithdrawal(
  adminId: string,
  input: { id: number; action: string; remark?: string },
) {
  if (!WITHDRAW_ACTIONS.has(input.action)) throw new Error("不支持的审核操作");
  const row = (await db.select().from(agentWithdrawals).where(eq(agentWithdrawals.id, input.id)).limit(1))[0];
  if (!row) throw new Error("提现申请不存在");

  let status = row.status;
  if (input.action === "approve") {
    if (row.status !== "pending") throw new Error("仅待审核申请可通过");
    status = "approved";
  } else if (input.action === "reject") {
    if (!["pending", "approved"].includes(row.status)) throw new Error("该申请不可驳回");
    status = "rejected";
  } else {
    if (row.status !== "approved") throw new Error("请先通过审核再标记打款");
    status = "paid";
  }

  const now = new Date();
  await db
    .update(agentWithdrawals)
    .set({
      status,
      auditBy: adminId,
      auditRemark: input.remark?.trim() || null,
      paidTime: status === "paid" ? now : null,
      updateTime: now,
    })
    .where(eq(agentWithdrawals.id, input.id));

  await recordAudit({
    adminId,
    action: `agent.withdrawal.${input.action}`,
    targetType: "agent",
    targetId: row.agentId,
    before: { status: row.status },
    after: { withdrawalId: input.id, status, amountCents: row.amountCents },
  });

  return { id: input.id, status };
}

export async function settlementAgentOptions() {
  const rows = await db.select().from(agentProfiles).orderBy(agentProfiles.agentId);
  return rows.map((row) => ({
    agentId: row.agentId,
    name: row.name || row.username || `代理 #${row.agentId}`,
    level: row.parentAgentId ? 2 : 1,
  }));
}

/** 待结算佣金汇总，用于结算页提示。 */
export async function pendingCommissionSummary() {
  const [row] = await db
    .select({
      agents: sql<number>`count(distinct ${agentCommissions.agentId})::int`,
      amount: sql<number>`coalesce(sum(${agentCommissions.commissionCents}), 0)::bigint`,
      count: count(),
    })
    .from(agentCommissions)
    .where(eq(agentCommissions.status, "pending"));

  return {
    agents: Number(row?.agents ?? 0),
    amountCents: Number(row?.amount ?? 0),
    commissions: Number(row?.count ?? 0),
  };
}
