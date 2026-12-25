import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";

import { db } from "@/server/db";
import {
  agentProfiles,
  aiTasks,
  apiConfigs,
  orders,
  packages,
  pointLogs,
  redeemCards,
  reverseTasks,
  users,
} from "@/server/db/schema";
import { getGenerationStatus, toGenerationRecord, toReverseTask } from "@/server/creations";
import { adminPackageList, savePackageExtra } from "@/server/packages";
import { adjustUserPoints, taskChannelsByIds } from "@/server/user-store";
import { createSessionToken } from "@/server/password";
import type { AdminSession } from "@/server/rbac";
import {
  ManageError,
  asRecord,
  bool,
  likePattern,
  num,
  paged,
  paging,
  seconds,
  str,
} from "@/server/manage-shared";

function adminId(session: AdminSession): string {
  return String(session.id);
}

/** 代理角色的数据范围；非代理返回 0（不限）。 */
function agentScope(session: AdminSession): number {
  return session.role === "agent" ? Number(session.agent_id) || 0 : 0;
}

async function assertUserInScope(
  session: AdminSession,
  userId: number,
  message = "无权访问该用户",
): Promise<void> {
  const scope = agentScope(session);
  if (scope <= 0) {
    if (session.role === "agent") throw new ManageError("当前代理账号未绑定代理档案", 403, 403);
    return;
  }
  const rows = await db
    .select({ agentId: users.agentId })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!rows.length) throw new ManageError("用户不存在", 404, 404);
  if (Number(rows[0].agentId ?? 0) !== scope) throw new ManageError(message, 403, 403);
}

/* ---------------------------------- users --------------------------------- */

function userRow(row: typeof users.$inferSelect, agent?: { name: string; username: string }) {
  return {
    id: row.id,
    agent_id: row.agentId,
    username: row.username,
    nickname: row.nickname,
    mobile: row.mobile,
    email: row.email,
    status: row.status,
    points: row.points,
    remark: row.remark,
    create_time: seconds(row.createTime),
    update_time: seconds(row.updateTime),
    agent_name: agent?.name ?? "",
    agent_username: agent?.username ?? "",
  };
}

export async function listUsers(session: AdminSession, url: URL) {
  const { page, limit, offset } = paging(url);
  const keyword = (url.searchParams.get("keyword") ?? "").trim();
  const status = url.searchParams.get("status") ?? "";
  const scoped = session.role === "agent" ? session.agent_id : 0;
  const agentId = scoped > 0 ? scoped : num(url.searchParams.get("agent_id"), 0);

  const conditions = [];
  if (keyword) {
    const pattern = likePattern(keyword);
    conditions.push(
      or(ilike(users.username, pattern), ilike(users.nickname, pattern), ilike(users.mobile, pattern)),
    );
  }
  if (status !== "" && status !== null) conditions.push(eq(users.status, num(status, 1)));
  if (agentId > 0) conditions.push(eq(users.agentId, agentId));

  const where = conditions.length ? and(...conditions) : undefined;
  const [rows, totals] = await Promise.all([
    db
      .select({ user: users, agentName: agentProfiles.name, agentUsername: agentProfiles.username })
      .from(users)
      .leftJoin(agentProfiles, eq(agentProfiles.agentId, sql`${users.agentId}::text`))
      .where(where)
      .orderBy(desc(users.createTime), desc(users.id))
      .limit(limit)
      .offset(offset),
    db.select({ value: sql<number>`count(*)::int` }).from(users).where(where),
  ]);

  return paged(
    rows.map((row) => userRow(row.user, { name: row.agentName ?? "", username: row.agentUsername ?? "" })),
    Number(totals[0]?.value ?? 0),
    page,
    limit,
  );
}

export async function getUser(session: AdminSession, userId: number) {
  await assertUserInScope(session, userId);
  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const row = rows[0];
  if (!row) throw new ManageError("用户不存在", 404, 404);
  return userRow(row);
}

export async function saveUser(
  session: AdminSession,
  input: Record<string, unknown>,
  userId = 0,
) {
  const now = new Date();
  const status = num(input.status, 1);
  const scope = agentScope(session);
  const agentId = scope > 0 ? scope : num(input.agent_id, 0);
  const nickname = str(input.nickname).slice(0, 64);
  const mobile = str(input.mobile).slice(0, 32);
  const email = str(input.email).slice(0, 128);
  const remark = str(input.remark);

  if (userId > 0) {
    await assertUserInScope(session, userId, "无权修改该用户");
    const [row] = await db
      .update(users)
      .set({ nickname, mobile, email, status, agentId, remark, updateTime: now })
      .where(eq(users.id, userId))
      .returning();
    if (!row) throw new ManageError("用户不存在", 404, 404);
    return { id: row.id };
  }

  const username = str(input.username).trim().toLowerCase();
  const password = str(input.password);
  if (!/^[a-zA-Z0-9_\u4e00-\u9fa5]{3,32}$/.test(username)) {
    throw new ManageError("用户名需为 3-32 位字母、数字、下划线或中文");
  }
  if (password.length < 6) throw new ManageError("初始密码至少 6 位");

  const { hashPassword } = await import("@/server/password");
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.username, username)).limit(1);
  if (existing.length) throw new ManageError("用户名已存在");

  const [row] = await db
    .insert(users)
    .values({
      username,
      passwordHash: await hashPassword(password),
      nickname: nickname || username,
      mobile,
      email,
      status,
      agentId,
      remark,
      updateTime: now,
    })
    .returning();
  if (!row) throw new ManageError("创建用户失败", 500, 500);
  return { id: row.id };
}

export async function deleteUser(session: AdminSession, userId: number) {
  await assertUserInScope(session, userId, "无权删除该用户");
  const rows = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
  if (!rows.length) throw new ManageError("用户不存在", 404, 404);
  await db.execute(sql`delete from user_sessions where user_id = ${userId}`);
  await db.delete(users).where(eq(users.id, userId));
  return { id: userId };
}

export async function adjustPoints(session: AdminSession, userId: number, input: Record<string, unknown>) {
  await assertUserInScope(session, userId, "无权调整该用户点数");
  const delta = Math.round(num(input.points, 0) || num(input.delta, 0) || num(input.amount, 0));
  if (!delta) throw new ManageError("点数变动不能为 0");
  const remark = str(input.remark) || str(input.reason) || "后台调整";
  const balance = await adjustUserPoints({
    userId,
    points: delta,
    scene: "admin_adjust",
    refType: "admin",
    refId: adminId(session),
    remark,
  });
  return { points: delta, balance };
}

export async function userPointLogs(session: AdminSession, userId: number) {
  await assertUserInScope(session, userId);
  const rows = await db
    .select()
    .from(pointLogs)
    .where(eq(pointLogs.userId, userId))
    .orderBy(desc(pointLogs.createTime), desc(pointLogs.id))
    .limit(200);
  const taskIds = rows
    .filter((row) => row.refType === "ai_task")
    .map((row) => Number(row.refId));
  const channelMap = await taskChannelsByIds(taskIds);
  return rows.map((row) => {
    const channel = row.refType === "ai_task" ? channelMap.get(Number(row.refId)) : undefined;
    return {
      id: row.id,
      points: row.points,
      balance: row.balance,
      scene: row.scene,
      remark: row.remark,
      create_time: seconds(row.createTime),
      createTime: row.createTime.toISOString(),
      ...(channel
        ? {
            api_config_id: channel.api_config_id,
            api_config_name: channel.api_config_name,
            api_vendor: channel.api_vendor,
          }
        : {}),
    };
  });
}

/* --------------------------------- orders --------------------------------- */

function orderRow(
  row: typeof orders.$inferSelect,
  user?: { username: string; nickname: string },
  agent?: { name: string },
) {
  return {
    id: row.id,
    order_no: row.orderNo,
    user_id: row.userId,
    agent_id: row.agentId,
    package_id: row.packageId,
    package_name: row.packageName,
    points: row.points,
    amount: row.amountCents,
    channel: row.channel,
    status: row.status,
    trade_no: str(asRecord(row.meta).trade_no),
    create_time: seconds(row.createTime),
    pay_time: seconds(row.paidAt),
    paid_time: seconds(row.paidAt),
    user_username: user?.username ?? "",
    user_nickname: user?.nickname ?? "",
    agent_name: agent?.name ?? "",
  };
}

export async function listAgentOrders(session: AdminSession, url: URL) {
  const { page, limit, offset } = paging(url);
  const status = (url.searchParams.get("status") ?? "").trim();
  const keyword = (url.searchParams.get("keyword") ?? "").trim();
  const scoped = session.role === "agent" ? session.agent_id : 0;
  const agentId = scoped > 0 ? scoped : num(url.searchParams.get("agent_id"), 0);

  const conditions = [];
  if (status) conditions.push(eq(orders.status, status));
  if (agentId > 0) conditions.push(eq(orders.agentId, agentId));
  if (keyword) {
    const pattern = likePattern(keyword);
    conditions.push(or(ilike(orders.orderNo, pattern), ilike(users.username, pattern)));
  }
  const where = conditions.length ? and(...conditions) : undefined;

  const base = db
    .select({ order: orders, username: users.username, nickname: users.nickname, agentName: agentProfiles.name })
    .from(orders)
    .leftJoin(users, eq(users.id, orders.userId))
    .leftJoin(agentProfiles, eq(agentProfiles.agentId, sql`${orders.agentId}::text`));

  const [rows, totals, summaries] = await Promise.all([
    base.where(where).orderBy(desc(orders.createTime), desc(orders.id)).limit(limit).offset(offset),
    db
      .select({ value: sql<number>`count(*)::int` })
      .from(orders)
      .leftJoin(users, eq(users.id, orders.userId))
      .where(where),
    db
      .select({
        orderCount: sql<number>`count(*)::int`,
        paidCount: sql<number>`count(*) filter (where ${orders.status} = 'paid')::int`,
        pendingCount: sql<number>`count(*) filter (where ${orders.status} = 'pending')::int`,
        paidAmount: sql<number>`coalesce(sum(${orders.amountCents}) filter (where ${orders.status} = 'paid'), 0)::int`,
      })
      .from(orders)
      .leftJoin(users, eq(users.id, orders.userId))
      .where(where),
  ]);

  const summary = summaries[0];
  const total = Number(totals[0]?.value ?? 0);
  return {
    ...paged(
      rows.map((row) =>
        orderRow(row.order, { username: row.username ?? "", nickname: row.nickname ?? "" }, {
          name: row.agentName ?? "",
        }),
      ),
      total,
      page,
      limit,
    ),
    summary: {
      order_count: Number(summary?.orderCount ?? 0),
      paid_count: Number(summary?.paidCount ?? 0),
      paid_amount: Number(summary?.paidAmount ?? 0),
      pending_count: Number(summary?.pendingCount ?? 0),
    },
  };
}

export async function userOrders(session: AdminSession, userId: number) {
  await assertUserInScope(session, userId);
  const rows = await db
    .select({ order: orders, agentName: agentProfiles.name })
    .from(orders)
    .leftJoin(agentProfiles, eq(agentProfiles.agentId, sql`${orders.agentId}::text`))
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.createTime), desc(orders.id))
    .limit(200);
  return rows.map((row) => orderRow(row.order, undefined, { name: row.agentName ?? "" }));
}

/* --------------------------------- packages -------------------------------- */

export async function listAdminPackages() {
  return adminPackageList();
}

export async function savePackage(session: AdminSession, input: Record<string, unknown>, id = 0) {
  const now = new Date();
  const values = {
    name: str(input.name).slice(0, 128) || "未命名套餐",
    points: Math.max(0, Math.round(num(input.points, 0))),
    price: Math.max(0, Math.round(num(input.price, 0))),
    remark: str(input.remark),
    virtualProductId: str(input.virtual_product_id),
    sort: Math.round(num(input.sort, 0)),
    status: num(input.status, 1) === 0 ? 0 : 1,
    updateTime: now,
  };

  let packageId = id;
  if (id > 0) {
    const [row] = await db.update(packages).set(values).where(eq(packages.id, id)).returning();
    if (!row) throw new ManageError("套餐不存在", 404, 404);
    packageId = row.id;
  } else {
    const [row] = await db.insert(packages).values(values).returning();
    if (!row) throw new ManageError("创建套餐失败", 500, 500);
    packageId = row.id;
  }

  if (input.bonus_points !== undefined || input.extra) {
    const extra = asRecord(input.extra);
    await savePackageExtra(adminId(session), {
      packageId,
      bonusPoints: num(input.bonus_points ?? extra.bonusPoints, 0),
      validDays: num(input.valid_days ?? extra.validDays, 0),
      recommended: bool(input.recommended ?? extra.recommended),
      channelPriceCents: num(input.channel_price ?? extra.channelPriceCents, 0),
    });
  }

  return { id: packageId };
}

export async function deletePackage(id: number) {
  await db.delete(packages).where(eq(packages.id, id));
  return { id };
}

/* ------------------------------- redeem cards ----------------------------- */

export async function listRedeemCards(url: URL) {
  const { page, limit, offset } = paging(url);
  const status = url.searchParams.get("status") ?? "";
  const keyword = (url.searchParams.get("keyword") ?? "").trim();
  const conditions = [];
  if (status !== "") conditions.push(eq(redeemCards.status, num(status, 0)));
  if (keyword) conditions.push(ilike(redeemCards.code, likePattern(keyword)));
  const where = conditions.length ? and(...conditions) : undefined;

  const [rows, totals] = await Promise.all([
    db
      .select({ card: redeemCards, username: users.username, nickname: users.nickname })
      .from(redeemCards)
      .leftJoin(users, eq(users.id, redeemCards.usedBy))
      .where(where)
      .orderBy(desc(redeemCards.createTime), desc(redeemCards.id))
      .limit(limit)
      .offset(offset),
    db.select({ value: sql<number>`count(*)::int` }).from(redeemCards).where(where),
  ]);

  return paged(
    rows.map((row) => ({
      id: row.card.id,
      code: row.card.code,
      points: row.card.points,
      status: row.card.status,
      used_by: row.card.usedBy ?? 0,
      used_at: seconds(row.card.usedAt),
      expires_at: seconds(row.card.expiresAt),
      remark: row.card.remark,
      create_time: seconds(row.card.createTime),
      used_username: row.username ?? "",
      used_nickname: row.nickname ?? "",
    })),
    Number(totals[0]?.value ?? 0),
    page,
    limit,
  );
}

function randomCode(prefix: string): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = createSessionToken();
  let code = "";
  for (let index = 0; index < 16; index += 1) {
    code += alphabet[parseInt(bytes.slice(index * 2, index * 2 + 2), 16) % alphabet.length];
  }
  return `${prefix}${code}`;
}

export async function generateRedeemCards(session: AdminSession, input: Record<string, unknown>) {
  const count = Math.min(500, Math.max(1, Math.round(num(input.count, 10))));
  const points = Math.max(1, Math.round(num(input.points, 100)));
  const prefix = str(input.prefix, "MJ").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4) || "MJ";
  const days = Math.max(0, Math.round(num(input.expires_days, 0)));
  const remark = str(input.remark);
  const expiresAt = days > 0 ? new Date(Date.now() + days * 86_400_000) : null;
  const batchNo = `B${Date.now()}`;

  const values = Array.from({ length: count }, () => ({
    code: randomCode(prefix),
    points,
    status: 0,
    batchNo,
    expiresAt,
    remark,
    createBy: adminId(session),
  }));

  const rows = await db.insert(redeemCards).values(values).returning({ code: redeemCards.code });
  return { count: rows.length, batch_no: batchNo, codes: rows.map((row) => row.code) };
}

export async function updateRedeemCard(id: number, input: Record<string, unknown>) {
  const patch: Record<string, unknown> = {};
  if (input.points !== undefined) patch.points = Math.max(0, Math.round(num(input.points, 0)));
  if (input.status !== undefined) patch.status = Math.round(num(input.status, 0));
  if (input.remark !== undefined) patch.remark = str(input.remark);
  if (input.expires_at !== undefined) {
    const value = num(input.expires_at, 0);
    patch.expiresAt = value > 0 ? new Date(value * 1000) : null;
  }
  if (!Object.keys(patch).length) throw new ManageError("没有可更新的字段");

  const [row] = await db.update(redeemCards).set(patch).where(eq(redeemCards.id, id)).returning();
  if (!row) throw new ManageError("卡密不存在", 404, 404);
  return { id: row.id };
}

export async function deleteRedeemCard(id: number) {
  await db.delete(redeemCards).where(eq(redeemCards.id, id));
  return { id };
}

/* ---------------------------------- tasks --------------------------------- */

export async function listTasks(session: AdminSession, url: URL) {
  const { page, limit, offset } = paging(url);
  const keyword = (url.searchParams.get("keyword") ?? "").trim();
  const operation = (url.searchParams.get("operation") ?? "").trim();
  const status = (url.searchParams.get("status") ?? "").trim();
  const userId = num(url.searchParams.get("user_id"), 0);
  const scope = agentScope(session);

  const conditions = [];
  if (scope > 0) {
    conditions.push(
      inArray(
        reverseTasks.userId,
        db.select({ id: users.id }).from(users).where(eq(users.agentId, scope)),
      ),
    );
  }
  if (operation) conditions.push(eq(reverseTasks.operation, operation));
  if (status) conditions.push(eq(reverseTasks.status, status));
  if (userId > 0) conditions.push(eq(reverseTasks.userId, userId));
  if (keyword) {
    const pattern = likePattern(keyword);
    conditions.push(or(ilike(reverseTasks.sourceUrl, pattern), ilike(reverseTasks.sourceFile, pattern)));
  }
  const where = conditions.length ? and(...conditions) : undefined;

  const [rows, totals] = await Promise.all([
    db
      .select({ task: reverseTasks, username: users.username, nickname: users.nickname })
      .from(reverseTasks)
      .leftJoin(users, eq(users.id, reverseTasks.userId))
      .where(where)
      .orderBy(desc(reverseTasks.createTime), desc(reverseTasks.id))
      .limit(limit)
      .offset(offset),
    db.select({ value: sql<number>`count(*)::int` }).from(reverseTasks).where(where),
  ]);

  return paged(
    rows.map((row) => ({
      ...toReverseTask(row.task),
      username: row.username ?? "",
      nickname: row.nickname ?? "",
    })),
    Number(totals[0]?.value ?? 0),
    page,
    limit,
  );
}

export async function taskDetail(session: AdminSession, id: number) {
  const rows = await db
    .select({
      task: reverseTasks,
      username: users.username,
      nickname: users.nickname,
      agentId: users.agentId,
    })
    .from(reverseTasks)
    .leftJoin(users, eq(users.id, reverseTasks.userId))
    .where(eq(reverseTasks.id, id))
    .limit(1);
  const row = rows[0];
  if (!row) throw new ManageError("任务不存在", 404, 404);
  const scope = agentScope(session);
  if (scope > 0 && Number(row.agentId ?? 0) !== scope) {
    throw new ManageError("无权查看该任务", 403, 403);
  }
  return {
    ...toReverseTask(row.task),
    username: row.username ?? "",
    nickname: row.nickname ?? "",
    raw_result: row.task.analysis,
  };
}

/* -------------------------------- generation ------------------------------ */

export async function listGenerations(session: AdminSession, url: URL) {
  const { page, limit, offset } = paging(url);
  const type = (url.searchParams.get("type") ?? "").trim();
  const state = (url.searchParams.get("state") ?? "").trim();
  const keyword = (url.searchParams.get("keyword") ?? "").trim();
  const userId = num(url.searchParams.get("user_id"), 0);
  const scope = agentScope(session);

  const conditions = [];
  if (scope > 0) {
    conditions.push(
      inArray(
        aiTasks.userId,
        db.select({ id: users.id }).from(users).where(eq(users.agentId, scope)),
      ),
    );
  }
  if (type === "video" || type === "image") conditions.push(eq(aiTasks.type, type));
  if (state) conditions.push(eq(aiTasks.state, state));
  if (userId > 0) conditions.push(eq(aiTasks.userId, userId));
  if (keyword) conditions.push(ilike(aiTasks.prompt, likePattern(keyword)));
  const where = conditions.length ? and(...conditions) : undefined;

  const [rows, totals] = await Promise.all([
    db
      .select({
        record: aiTasks,
        username: users.username,
        nickname: users.nickname,
        agentId: users.agentId,
        apiConfigName: apiConfigs.name,
      })
      .from(aiTasks)
      .leftJoin(users, eq(users.id, aiTasks.userId))
      .leftJoin(apiConfigs, eq(apiConfigs.id, aiTasks.apiConfigId))
      .where(where)
      .orderBy(desc(aiTasks.createTime), desc(aiTasks.id))
      .limit(limit)
      .offset(offset),
    db.select({ value: sql<number>`count(*)::int` }).from(aiTasks).where(where),
  ]);

  return paged(
    rows.map((row) => ({
      ...toGenerationRecord(row.record, undefined, row.apiConfigName ?? ""),
      username: row.username ?? "",
      agent_id: row.agentId ?? 0,
      user: {
        id: row.record.userId,
        username: row.username ?? "",
        nickname: row.nickname ?? "",
      },
    })),
    Number(totals[0]?.value ?? 0),
    page,
    limit,
  );
}

export async function generationDetail(session: AdminSession, id: number) {
  const rows = await db
    .select({
      record: aiTasks,
      username: users.username,
      nickname: users.nickname,
      agentId: users.agentId,
      apiConfigName: apiConfigs.name,
    })
    .from(aiTasks)
    .leftJoin(users, eq(users.id, aiTasks.userId))
    .leftJoin(apiConfigs, eq(apiConfigs.id, aiTasks.apiConfigId))
    .where(eq(aiTasks.id, id))
    .limit(1);
  const row = rows[0];
  if (!row) throw new ManageError("生成记录不存在", 404, 404);
  const scope = agentScope(session);
  if (scope > 0 && Number(row.agentId ?? 0) !== scope) {
    throw new ManageError("无权查看该生成记录", 403, 403);
  }
  return {
    ...toGenerationRecord(row.record, undefined, row.apiConfigName ?? ""),
    username: row.username ?? "",
    agent_id: row.agentId ?? 0,
    user: { id: row.record.userId, username: row.username ?? "", nickname: row.nickname ?? "" },
    raw_result: row.record.options,
  };
}

export async function deleteGeneration(session: AdminSession, id: number) {
  const scope = agentScope(session);
  if (scope > 0) {
    const rows = await db
      .select({ agentId: users.agentId })
      .from(aiTasks)
      .leftJoin(users, eq(users.id, aiTasks.userId))
      .where(eq(aiTasks.id, id))
      .limit(1);
    if (!rows.length) throw new ManageError("生成记录不存在", 404, 404);
    if (Number(rows[0].agentId ?? 0) !== scope) {
      throw new ManageError("无权删除该生成记录", 403, 403);
    }
  }
  await db.delete(aiTasks).where(eq(aiTasks.id, id));
  return { id };
}

export async function syncGenerations(limit: number) {
  const size = Math.min(200, Math.max(1, Math.round(limit) || 50));
  const rows = await db
    .select()
    .from(aiTasks)
    .where(inArray(aiTasks.state, ["running", "pending"]))
    .orderBy(desc(aiTasks.createTime))
    .limit(size);

  let updated = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      const result = await getGenerationStatus(row.userId, row.type as "video" | "image", row.providerTaskId);
      if (result.state === "succeeded") updated += 1;
    } catch {
      failed += 1;
    }
  }
  return { updated, failed };
}

/** 后台按任务号查询生成状态：先定位本地记录，再复用前台结算逻辑。 */
export async function adminGenerationStatus(
  session: AdminSession,
  type: string,
  taskId: string,
) {
  if (!taskId) throw new ManageError("缺少任务号");
  const numeric = Number(taskId);
  const rows = await db
    .select({ record: aiTasks, agentId: users.agentId })
    .from(aiTasks)
    .leftJoin(users, eq(users.id, aiTasks.userId))
    .where(
      Number.isFinite(numeric) && numeric > 0
        ? eq(aiTasks.id, numeric)
        : eq(aiTasks.providerTaskId, taskId),
    )
    .limit(1);
  const row = rows[0];
  if (!row) throw new ManageError("生成任务不存在", 404, 404);
  const scope = agentScope(session);
  if (scope > 0 && Number(row.agentId ?? 0) !== scope) {
    throw new ManageError("无权查看该生成任务", 403, 403);
  }
  const record = row.record;
  return getGenerationStatus(
    record.userId,
    (type || record.type) as "video" | "image",
    taskId,
  );
}

