import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loginAdmin } from "@/server/admin-auth";
import { db } from "@/server/db";
import { pointLogs, users } from "@/server/db/schema";
import { handleManageRequest } from "@/server/manage";
import { saveUser } from "@/server/manage-core";
import { getAdminSession } from "@/server/rbac";

import { adminRequest, TestContext } from "./helpers";

const ctx = new TestContext();

let agentA: { agentId: number };
let agentB: { agentId: number };
let adminAToken: string;
let userA: typeof users.$inferSelect;
let userB: typeof users.$inferSelect;

beforeAll(async () => {
  agentA = await ctx.createAgent("a");
  agentB = await ctx.createAgent("b");

  const adminAAccount = await ctx.createAdmin("agent", { agentId: agentA.agentId });
  adminAToken = (await loginAdmin({ username: adminAAccount.username, password: adminAAccount.password })).token;

  userA = await ctx.createUser("a", agentA.agentId);
  userB = await ctx.createUser("b", agentB.agentId);
}, 60_000);

afterAll(async () => {
  await ctx.cleanup();
});

describe("代理数据隔离", () => {
  it("代理只能看到自己名下的用户", async () => {
    const data = (await handleManageRequest(
      adminRequest("/admin/users?keyword=zz_", adminAToken),
      "/admin/users?keyword=zz_",
      "GET",
    )) as { list: Array<{ id: number; agent_id: number }>; total: number };

    expect(data.list.length).toBeGreaterThan(0);
    expect(data.list.every((item) => item.agent_id === agentA.agentId)).toBe(true);
    expect(data.list.some((item) => item.id === userB.id)).toBe(false);
  });

  it("代理读取其他代理的用户返回 403", async () => {
    const path = `/admin/users/${userB.id}`;
    await expect(handleManageRequest(adminRequest(path, adminAToken), path, "GET")).rejects.toMatchObject({
      status: 403,
      message: "无权访问该用户",
    });
  });

  it("代理调整其他代理用户点数返回 403", async () => {
    const path = `/admin/users/${userB.id}/points`;
    await expect(
      handleManageRequest(
        adminRequest(path, adminAToken, { method: "POST", body: { points: 10, remark: "越权测试" } }),
        path,
        "POST",
        { audit: false },
      ),
    ).rejects.toMatchObject({ status: 403, message: "无权调整该用户点数" });

    const [row] = await db.select({ points: users.points }).from(users).where(eq(users.id, userB.id));
    expect(row.points).toBe(0);
  });

  it("代理角色没有 users:manage 权限，无法通过分发器创建用户", async () => {
    const path = "/admin/users";
    await expect(
      handleManageRequest(
        adminRequest(path, adminAToken, {
          method: "POST",
          body: { username: ctx.name("denied"), password: "Passw0rd!test" },
        }),
        path,
        "POST",
        { audit: false },
      ),
    ).rejects.toMatchObject({ status: 403, message: "无权限执行此操作" });
  });

  it("创建用户时强制归属到代理自己的 ID", async () => {
    const session = await getAdminSession(adminRequest("/admin/users", adminAToken));
    expect(session).not.toBeNull();

    const username = ctx.name("created_by_a");
    const result = await saveUser(session!, {
      username,
      password: "Passw0rd!test",
      nickname: "归属测试",
      agent_id: agentB.agentId,
    });

    expect(result.id).toBeGreaterThan(0);
    ctx.trackUserId(result.id);

    const [row] = await db.select({ agentId: users.agentId }).from(users).where(eq(users.id, result.id));
    expect(row.agentId).toBe(agentA.agentId);

    // 代理也不能把已有用户改挂到其他代理
    await expect(
      saveUser(session!, { nickname: "改归属", agent_id: agentB.agentId }, result.id),
    ).resolves.toMatchObject({ id: result.id });
    const [updated] = await db
      .select({ agentId: users.agentId })
      .from(users)
      .where(eq(users.id, result.id));
    expect(updated.agentId).toBe(agentA.agentId);
  });

  it("代理可以调整自己用户的点数并写入流水", async () => {
    const path = `/admin/users/${userA.id}/points`;
    const result = (await handleManageRequest(
      adminRequest(path, adminAToken, {
        method: "POST",
        body: { points: 10, remark: "代理调点测试" },
      }),
      path,
      "POST",
      { audit: false },
    )) as { points: number; balance: number };

    expect(result.points).toBe(10);
    expect(result.balance).toBe(10);

    const logs = await db.select().from(pointLogs).where(eq(pointLogs.userId, userA.id));
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ scene: "admin_adjust", points: 10, balance: 10 });
  });
});
