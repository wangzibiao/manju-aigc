import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { findAdminByToken, loginAdmin, revokeAdminSession } from "@/server/admin-auth";
import { handleManageRequest } from "@/server/manage";
import { RateLimitError } from "@/server/rate-limit";

import { adminRequest, TestContext } from "./helpers";

const ctx = new TestContext();

let superAdmin: { token: string; username: string };
let editor: { token: string; username: string };

beforeAll(async () => {
  const superAccount = await ctx.createAdmin("super_admin");
  const editorAccount = await ctx.createAdmin("editor");
  superAdmin = {
    username: superAccount.username,
    token: (await loginAdmin({ username: superAccount.username, password: superAccount.password })).token,
  };
  editor = {
    username: editorAccount.username,
    token: (await loginAdmin({ username: editorAccount.username, password: editorAccount.password })).token,
  };
}, 60_000);

afterAll(async () => {
  await ctx.cleanup();
});

describe("管理员登录与 RBAC", () => {
  it("登录成功后签发 Token，并能按 Token 还原会话", async () => {
    const session = await findAdminByToken(superAdmin.token);
    expect(session).not.toBeNull();
    expect(session?.username).toBe(superAdmin.username);
    expect(session?.role).toBe("super_admin");
  });

  it("有效 Token 可以访问已登记接口", async () => {
    const request = adminRequest("/admin/users", superAdmin.token);
    const data = (await handleManageRequest(request, "/admin/users", "GET")) as {
      list: unknown[];
      total: number;
    };
    expect(Array.isArray(data.list)).toBe(true);
    expect(typeof data.total).toBe("number");
  });

  it("未登记的接口 fail closed（403）", async () => {
    const request = adminRequest("/admin/not-registered", superAdmin.token);
    await expect(handleManageRequest(request, "/admin/not-registered", "GET")).rejects.toMatchObject({
      status: 403,
      message: expect.stringContaining("接口未配置权限"),
    });
  });

  it("权限不足的角色访问已登记接口返回 403", async () => {
    // editor 没有 users:view 权限
    const request = adminRequest("/admin/users", editor.token);
    await expect(handleManageRequest(request, "/admin/users", "GET")).rejects.toMatchObject({
      status: 403,
      message: "无权限执行此操作",
    });
  });

  it("伪造 Token 返回 401", async () => {
    const request = adminRequest("/admin/users", "not-a-real-token");
    await expect(handleManageRequest(request, "/admin/users", "GET")).rejects.toMatchObject({
      status: 401,
      message: "请先登录",
    });
  });

  it("注销后 Token 立即失效", async () => {
    const account = await ctx.createAdmin("support");
    const { token } = await loginAdmin({ username: account.username, password: account.password });
    expect(await findAdminByToken(token)).not.toBeNull();
    await revokeAdminSession(token);
    expect(await findAdminByToken(token)).toBeNull();
  });

  it("同一账号连续登录失败 10 次后触发限流（429）", async () => {
    const username = ctx.name("ratelimit");
    const ip = `10.250.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}`;

    for (let attempt = 0; attempt < 10; attempt += 1) {
      await expect(loginAdmin({ username, password: "wrong-password", ip })).rejects.toThrow(
        "账号或密码错误",
      );
    }

    await expect(loginAdmin({ username, password: "wrong-password", ip })).rejects.toBeInstanceOf(
      RateLimitError,
    );
    await expect(loginAdmin({ username, password: "wrong-password", ip })).rejects.toMatchObject({
      status: 429,
    });
  }, 60_000);
});
