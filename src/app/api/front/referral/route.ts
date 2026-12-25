import { desc, eq, sql } from "drizzle-orm";

import { getSessionUser, unauthorized } from "@/server/auth";
import { db } from "@/server/db";
import { users } from "@/server/db/schema";

export const dynamic = "force-dynamic";

function inviteCode(userId: number): string {
  return userId.toString(36).toUpperCase();
}

export async function GET(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const code = inviteCode(session.id);
  const origin = new URL(request.url).origin;

  const [rows, totals] = await Promise.all([
    db
      .select({
        id: users.id,
        username: users.username,
        nickname: users.nickname,
        createTime: users.createTime,
      })
      .from(users)
      .where(eq(users.referredBy, code))
      .orderBy(desc(users.id))
      .limit(20),
    db
      .select({ value: sql<number>`count(*)::int` })
      .from(users)
      .where(eq(users.referredBy, code)),
  ]);

  const inviteCount = Number(totals[0]?.value ?? 0);
  return Response.json({
    code: 0,
    message: "ok",
    data: {
      code,
      invite_code: code,
      invite_url: `${origin}/?scene=${code}`,
      invite_count: inviteCount,
      reward_points: 0,
      total_reward_points: 0,
      pending_reward_points: 0,
      bound_code: "",
      rules: ["分享邀请链接，好友注册后自动归因", "邀请奖励由运营在后台发放"],
      list: rows.map((row) => ({
        id: row.id,
        user_id: row.id,
        username: row.username,
        nickname: row.nickname,
        status: "registered",
        reward_points: 0,
        create_time: Math.floor(row.createTime.getTime() / 1000),
      })),
    },
  });
}

export async function POST(request: Request) {
  const session = await getSessionUser(request);
  if (!session) return unauthorized();

  const body = (await request.json().catch(() => null)) as { code?: string } | null;
  const code = (body?.code ?? "").trim().toUpperCase();
  if (!code) return Response.json({ code: 400, message: "请输入邀请码" }, { status: 400 });
  if (code === inviteCode(session.id)) {
    return Response.json({ code: 400, message: "不能填写自己的邀请码" }, { status: 400 });
  }

  const rows = await db.select({ referredBy: users.referredBy }).from(users).where(eq(users.id, session.id)).limit(1);
  if (!rows.length) return unauthorized();
  if (rows[0].referredBy) {
    return Response.json({ code: 400, message: "已绑定邀请关系" }, { status: 400 });
  }

  await db
    .update(users)
    .set({ referredBy: code, updateTime: new Date() })
    .where(eq(users.id, session.id));
  return Response.json({ code: 0, message: "ok", data: { code } });
}
