import { and, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";

import { vendorLabelForProvider } from "@/lib/provider-labels";
import { db } from "@/server/db";
import {
  agentProfiles,
  aiTasks,
  apiConfigs,
  orders,
  pointLogs,
  redeemCards,
  userSessions,
  users,
} from "@/server/db/schema";
import type { User } from "@/lib/api/types";
import { createSessionToken, hashPassword, normalizeUsername, verifyPassword } from "@/server/password";
import {
  assertLoginAllowed,
  assertRegisterAllowed,
  recordLoginFailure,
  recordLoginSuccess,
  recordRegisterAttempt,
} from "@/server/rate-limit";

export type UserRow = typeof users.$inferSelect;

const USER_SESSION_DAYS = 30;

export function publicUser(row: UserRow): User {
  return {
    id: row.id,
    agent_id: row.agentId,
    username: row.username,
    nickname: row.nickname,
    avatar: row.avatar,
    mobile: row.mobile,
    email: row.email,
    status: row.status,
    points: row.points,
    wechat_openid: "",
  };
}

export async function findUserByUsername(username: string): Promise<UserRow | null> {
  const rows = await db
    .select()
    .from(users)
    .where(eq(users.username, normalizeUsername(username)))
    .limit(1);
  return rows[0] ?? null;
}

export async function findUserById(id: number): Promise<UserRow | null> {
  const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return rows[0] ?? null;
}

async function resolveAgentId(code: string): Promise<number> {
  const value = code.trim();
  if (!value) return 0;
  const rows = await db
    .select({ agentId: agentProfiles.agentId })
    .from(agentProfiles)
    .where(
      sql`(${agentProfiles.agentCode} = ${value} or lower(${agentProfiles.username}) = ${value.toLowerCase()})`,
    )
    .limit(1);
  return Number(rows[0]?.agentId ?? 0) || 0;
}

export async function registerUser(input: {
  username: string;
  password: string;
  nickname?: string;
  agentCode?: string;
  ip?: string;
  userAgent?: string;
}): Promise<{ user: UserRow; token: string }> {
  const username = normalizeUsername(input.username);
  if (!/^[a-zA-Z0-9_\u4e00-\u9fa5]{3,32}$/.test(username)) {
    throw new Error("用户名需为 3-32 位字母、数字、下划线或中文");
  }
  if (input.password.length < 6) throw new Error("密码至少 6 位");

  const ip = input.ip ?? "";
  assertRegisterAllowed(ip);
  recordRegisterAttempt(ip);

  const existing = await findUserByUsername(username);
  if (existing) throw new Error("用户名已存在");

  const agentId = await resolveAgentId(input.agentCode ?? "");
  const passwordHash = await hashPassword(input.password);
  const now = new Date();

  const [row] = await db
    .insert(users)
    .values({
      username,
      passwordHash,
      nickname: (input.nickname ?? "").trim().slice(0, 64) || username,
      agentId,
      referredBy: (input.agentCode ?? "").trim().slice(0, 64),
      lastLoginAt: now,
      updateTime: now,
    })
    .returning();

  if (!row) throw new Error("注册失败，请稍后重试");
  const token = await issueUserSession(row.id, input.ip, input.userAgent, now);
  return { user: row, token };
}

export async function loginUser(input: {
  username: string;
  password: string;
  ip?: string;
  userAgent?: string;
}): Promise<{ user: UserRow; token: string }> {
  const username = normalizeUsername(input.username);
  const ip = input.ip ?? "";
  assertLoginAllowed("user", username, ip);

  const row = await findUserByUsername(username);
  if (!row) {
    recordLoginFailure("user", username, ip);
    throw new Error("用户名或密码错误");
  }
  if (row.status !== 1) throw new Error("账号已被禁用，请联系客服");

  const valid = await verifyPassword(input.password, row.passwordHash);
  if (!valid) {
    recordLoginFailure("user", username, ip);
    throw new Error("用户名或密码错误");
  }
  recordLoginSuccess("user", username);

  const now = new Date();
  await db
    .update(users)
    .set({ lastLoginAt: now, updateTime: now })
    .where(eq(users.id, row.id));
  const token = await issueUserSession(row.id, input.ip, input.userAgent, now);
  return { user: { ...row, lastLoginAt: now }, token };
}

export async function issueUserSession(
  userId: number,
  ip = "",
  userAgent = "",
  now = new Date(),
): Promise<string> {
  const token = createSessionToken();
  const expiresAt = new Date(now.getTime() + USER_SESSION_DAYS * 24 * 60 * 60 * 1000);
  await db.insert(userSessions).values({
    token,
    userId,
    expiresAt,
    ip: ip.slice(0, 64),
    userAgent: (userAgent || "").slice(0, 500),
  });
  return token;
}

export async function findUserByToken(token: string): Promise<UserRow | null> {
  const value = token.trim();
  if (!value) return null;
  const rows = await db
    .select({ user: users })
    .from(userSessions)
    .innerJoin(users, eq(users.id, userSessions.userId))
    .where(
      and(
        eq(userSessions.token, value),
        isNull(userSessions.revokedAt),
        gt(userSessions.expiresAt, new Date()),
        eq(users.status, 1),
      ),
    )
    .limit(1);
  return rows[0]?.user ?? null;
}

export async function revokeUserSession(token: string): Promise<void> {
  const value = token.trim();
  if (!value) return;
  await db
    .update(userSessions)
    .set({ revokedAt: new Date() })
    .where(eq(userSessions.token, value));
}

export async function updateUserNickname(userId: number, nickname: string): Promise<UserRow | null> {
  const value = nickname.trim().slice(0, 64);
  const [row] = await db
    .update(users)
    .set({ nickname: value, updateTime: new Date() })
    .where(eq(users.id, userId))
    .returning();
  return row ?? null;
}

export type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type AdjustPointsInput = {
  userId: number;
  points: number;
  scene: string;
  refType?: string;
  refId?: string;
  remark?: string;
  entryType?: "charge" | "refund" | "adjust";
  runId?: number;
  runStepId?: number;
  idempotencyKey?: string;
};

/** 在调用方事务内变动点数并写流水，供「建任务 + 预扣」这类原子操作复用。 */
export async function adjustUserPointsTx(tx: DbTx, input: AdjustPointsInput): Promise<number> {
  const rows = await tx
    .select({ points: users.points })
    .from(users)
    .where(eq(users.id, input.userId))
    .for("update")
    .limit(1);
  if (!rows.length) throw new Error("用户不存在");

  const balance = rows[0].points + input.points;
  if (balance < 0) throw new Error("点数余额不足");

  await tx
    .update(users)
    .set({ points: balance, updateTime: new Date() })
    .where(eq(users.id, input.userId));

  await tx.insert(pointLogs).values({
    userId: input.userId,
    scene: input.scene,
    refType: input.refType ?? "",
    refId: input.refId ?? "",
    points: input.points,
    balance,
    remark: input.remark ?? "",
    entryType: input.entryType ?? "",
    runId: input.runId ?? null,
    runStepId: input.runStepId ?? null,
    idempotencyKey: input.idempotencyKey ?? "",
  });

  return balance;
}

/** 点数变动（同一事务内更新余额并写流水），返回变动后余额。 */
export async function adjustUserPoints(input: AdjustPointsInput): Promise<number> {
  return db.transaction((tx) => adjustUserPointsTx(tx, input));
}

export type TaskChannelMeta = {
  api_config_id: number | null;
  api_config_name: string;
  api_vendor: string;
};

/** 按 ai_tasks 主键批量取实际命中渠道，供计费流水展示上游厂商/渠道。 */
export async function taskChannelsByIds(ids: number[]): Promise<Map<number, TaskChannelMeta>> {
  const unique = [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))];
  if (!unique.length) return new Map();
  const rows = await db
    .select({
      id: aiTasks.id,
      provider: aiTasks.provider,
      apiConfigId: aiTasks.apiConfigId,
      options: aiTasks.options,
      configName: apiConfigs.name,
    })
    .from(aiTasks)
    .leftJoin(apiConfigs, eq(apiConfigs.id, aiTasks.apiConfigId))
    .where(inArray(aiTasks.id, unique));
  return new Map(
    rows.map((row) => {
      const options = (row.options ?? {}) as Record<string, unknown>;
      const snapshotName =
        typeof options.api_config_name === "string" ? options.api_config_name : "";
      return [
        row.id,
        {
          api_config_id: row.apiConfigId ?? null,
          api_config_name: snapshotName || row.configName || "",
          api_vendor: vendorLabelForProvider(row.provider),
        },
      ];
    }),
  );
}

export async function listPointLogs(
  userId: number,
  type: string,
  page: number,
  limit: number,
): Promise<{ list: unknown[]; total: number; page: number; limit: number; total_pages: number }> {
  const conditions = [eq(pointLogs.userId, userId)];
  if (type === "consume") conditions.push(sql`${pointLogs.points} < 0`);
  if (type === "refund") conditions.push(sql`${pointLogs.points} > 0 and ${pointLogs.scene} like '%refund%'`);
  if (type === "recharge") conditions.push(sql`${pointLogs.scene} in ('recharge','redeem')`);

  const where = and(...conditions);
  const offset = (page - 1) * limit;
  const [rows, totals] = await Promise.all([
    db
      .select()
      .from(pointLogs)
      .where(where)
      .orderBy(desc(pointLogs.createTime), desc(pointLogs.id))
      .limit(limit)
      .offset(offset),
    db.select({ value: sql<number>`count(*)::int` }).from(pointLogs).where(where),
  ]);

  const taskIds = rows
    .filter((row) => row.refType === "ai_task")
    .map((row) => Number(row.refId));
  const channelMap = await taskChannelsByIds(taskIds);

  const total = Number(totals[0]?.value ?? 0);
  return {
    list: rows.map((row) => {
      const channel = row.refType === "ai_task" ? channelMap.get(Number(row.refId)) : undefined;
      return {
        id: row.id,
        scene: row.scene,
        ref_type: row.refType,
        ref_id: row.refId,
        points: row.points,
        balance: row.balance,
        remark: row.remark,
        create_time: Math.floor(row.createTime.getTime() / 1000),
        ...(channel
          ? {
              api_config_id: channel.api_config_id,
              api_config_name: channel.api_config_name,
              api_vendor: channel.api_vendor,
            }
          : {}),
      };
    }),
    total,
    page,
    limit,
    total_pages: Math.max(1, Math.ceil(total / limit)),
  };
}

export async function redeemCard(userId: number, code: string): Promise<{ points: number; balance: number }> {
  const value = code.trim().toUpperCase();
  if (!value) throw new Error("请输入卡密");

  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(redeemCards)
      .where(eq(redeemCards.code, value))
      .for("update")
      .limit(1);
    const card = rows[0];
    if (!card) throw new Error("卡密不存在");
    if (card.status === 1) throw new Error("卡密已被使用");
    if (card.status === 2) throw new Error("卡密已作废");
    if (card.expiresAt && card.expiresAt.getTime() < Date.now()) throw new Error("卡密已过期");

    const userRows = await tx
      .select({ points: users.points })
      .from(users)
      .where(eq(users.id, userId))
      .for("update")
      .limit(1);
    if (!userRows.length) throw new Error("用户不存在");

    const balance = userRows[0].points + card.points;
    const now = new Date();
    await tx.update(users).set({ points: balance, updateTime: now }).where(eq(users.id, userId));
    await tx
      .update(redeemCards)
      .set({ status: 1, usedBy: userId, usedAt: now })
      .where(eq(redeemCards.id, card.id));
    await tx.insert(pointLogs).values({
      userId,
      scene: "redeem",
      refType: "redeem_card",
      refId: String(card.id),
      points: card.points,
      balance,
      remark: `卡密兑换 ${value}`,
    });

    return { points: card.points, balance };
  });
}

export async function listUserOrders(userId: number): Promise<unknown[]> {
  const rows = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.createTime))
    .limit(50);
  return rows.map((row) => ({
    order_no: row.orderNo,
    package_id: row.packageId,
    package_name: row.packageName,
    points: row.points,
    amount: row.amountCents,
    amount_yuan: (row.amountCents / 100).toFixed(2),
    channel: row.channel,
    channel_label: row.channel,
    status: row.status,
    pay_url: "",
    qr_code: "",
    create_time: Math.floor(row.createTime.getTime() / 1000),
  }));
}
