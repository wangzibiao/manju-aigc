import { inArray } from "drizzle-orm";

import type { AdminRole } from "@/lib/permissions";
import { ensureAdminAccount } from "@/server/admin-auth";
import { db } from "@/server/db";
import {
  adminAccounts,
  adminSessions,
  agentProfiles,
  aiTasks,
  auditLogs,
  dictionaries,
  dictionaryVersions,
  imageProjectEdges,
  imageProjectNodes,
  imageProjects,
  insights,
  modelCalls,
  orders,
  packageExtras,
  packages,
  pointLogs,
  reverseTasks,
  runSteps,
  runs,
  scenarioVersions,
  scenarios,
  skillVersions,
  skills,
  userSessions,
  users,
  webhookDeliveries,
  webhookEndpoints,
} from "@/server/db/schema";
import { hashPassword } from "@/server/password";
import { adjustUserPoints } from "@/server/user-store";

let sequence = 0;

/** 唯一后缀：测试数据都带此前缀，便于定位残留。 */
function nextSuffix(): string {
  sequence += 1;
  return `${Date.now().toString(36)}${sequence.toString(36)}`;
}

/** 代理 ID 使用一个大号随机区间，避免与真实数据冲突。 */
function nextAgentId(): number {
  sequence += 1;
  return 880_000_000 + (Date.now() % 10_000) * 100 + sequence;
}

export class TestContext {
  readonly suffix = nextSuffix();
  private adminIds: number[] = [];
  private adminKeys: string[] = [];
  private agentRowIds: number[] = [];
  private userIds: number[] = [];
  private packageIds: number[] = [];
  private endpointIds: number[] = [];
  private skillIds: number[] = [];
  private dictionaryIds: number[] = [];
  private runIds: number[] = [];
  private scenarioIds: number[] = [];
  private imageProjectIds: number[] = [];

  name(label: string): string {
    return `zz_${this.suffix}_${label}`.slice(0, 40).toLowerCase();
  }

  async createAgent(label: string, agentId = nextAgentId()) {
    const [row] = await db
      .insert(agentProfiles)
      .values({
        agentId: String(agentId),
        username: this.name(`agent_${label}`),
        name: `测试代理 ${label}`,
        agentCode: this.name(`code_${label}`),
      })
      .returning();
    if (!row) throw new Error("创建代理档案失败");
    this.agentRowIds.push(row.id);
    return { agentId, row };
  }

  async createAdmin(role: AdminRole, options: { agentId?: number } = {}) {
    const username = this.name(`admin_${role}`);
    const password = "Passw0rd!test";
    const row = await ensureAdminAccount({ username, password, role, agentId: options.agentId });
    this.adminIds.push(row.id);
    this.adminKeys.push(row.adminId);
    return { row, username, password };
  }

  async createUser(label: string, agentId = 0) {
    const username = this.name(`user_${label}`);
    const [row] = await db
      .insert(users)
      .values({
        username,
        passwordHash: await hashPassword("Passw0rd!test"),
        nickname: `测试用户 ${label}`,
        agentId,
        updateTime: new Date(),
      })
      .returning();
    if (!row) throw new Error("创建测试用户失败");
    this.userIds.push(row.id);
    return row;
  }

  async fundUser(userId: number, points: number) {
    await adjustUserPoints({ userId, points, scene: "recharge", remark: "测试充值" });
  }

  async createPackage(
    points: number,
    priceCents: number,
    extra?: { bonusPoints?: number; channelPriceCents?: number },
  ) {
    const [row] = await db
      .insert(packages)
      .values({
        name: this.name("pkg"),
        points,
        price: priceCents,
        updateTime: new Date(),
      })
      .returning();
    if (!row) throw new Error("创建测试套餐失败");
    this.packageIds.push(row.id);

    if (extra) {
      await db.insert(packageExtras).values({
        packageId: row.id,
        bonusPoints: extra.bonusPoints ?? 0,
        channelPriceCents: extra.channelPriceCents ?? 0,
        updateTime: new Date(),
      });
    }
    return row;
  }

  async createWebhookEndpoint(input: {
    url: string;
    secret: string;
    events: string[];
    status?: string;
    name?: string;
  }) {
    const [row] = await db
      .insert(webhookEndpoints)
      .values({
        name: input.name ?? this.name("hook"),
        url: input.url,
        secret: input.secret,
        events: input.events,
        status: input.status ?? "active",
        updateTime: new Date(),
      })
      .returning();
    if (!row) throw new Error("创建 Webhook 端点失败");
    this.endpointIds.push(row.id);
    return row;
  }

  trackUserId(id: number): void {
    this.userIds.push(id);
  }

  trackPackageId(id: number): void {
    this.packageIds.push(id);
  }

  trackSkillId(id: number): void {
    this.skillIds.push(id);
  }

  trackDictionaryId(id: number): void {
    this.dictionaryIds.push(id);
  }

  trackRunId(id: number): void {
    this.runIds.push(id);
  }

  trackScenarioId(id: number): void {
    this.scenarioIds.push(id);
  }

  trackImageProjectId(id: number): void {
    this.imageProjectIds.push(id);
  }

  async cleanup(): Promise<void> {
    if (this.runIds.length) {
      await db.delete(runSteps).where(inArray(runSteps.runId, this.runIds));
      await db.delete(runs).where(inArray(runs.id, this.runIds));
    }
    if (this.scenarioIds.length) {
      await db
        .delete(scenarioVersions)
        .where(inArray(scenarioVersions.scenarioId, this.scenarioIds));
      await db.delete(scenarios).where(inArray(scenarios.id, this.scenarioIds));
    }
    if (this.skillIds.length) {
      await db.delete(skillVersions).where(inArray(skillVersions.skillId, this.skillIds));
      await db.delete(skills).where(inArray(skills.id, this.skillIds));
    }
    if (this.dictionaryIds.length) {
      await db
        .delete(dictionaryVersions)
        .where(inArray(dictionaryVersions.dictionaryId, this.dictionaryIds));
      await db.delete(dictionaries).where(inArray(dictionaries.id, this.dictionaryIds));
    }
    if (this.endpointIds.length) {
      await db.delete(webhookDeliveries).where(inArray(webhookDeliveries.endpointId, this.endpointIds));
      await db.delete(webhookEndpoints).where(inArray(webhookEndpoints.id, this.endpointIds));
    }
    if (this.imageProjectIds.length) {
      await db
        .delete(imageProjectEdges)
        .where(inArray(imageProjectEdges.projectId, this.imageProjectIds));
      await db
        .delete(imageProjectNodes)
        .where(inArray(imageProjectNodes.projectId, this.imageProjectIds));
      await db.delete(imageProjects).where(inArray(imageProjects.id, this.imageProjectIds));
    }
    if (this.userIds.length) {
      const ownedRuns = await db
        .select({ id: runs.id })
        .from(runs)
        .where(inArray(runs.userId, this.userIds));
      if (ownedRuns.length) {
        const ownedRunIds = ownedRuns.map((row) => row.id);
        await db.delete(runSteps).where(inArray(runSteps.runId, ownedRunIds));
        await db.delete(runs).where(inArray(runs.id, ownedRunIds));
      }
      await db.delete(modelCalls).where(inArray(modelCalls.userId, this.userIds));
      await db.delete(reverseTasks).where(inArray(reverseTasks.userId, this.userIds));
      await db.delete(insights).where(inArray(insights.userId, this.userIds));
      await db.delete(orders).where(inArray(orders.userId, this.userIds));
      await db.delete(pointLogs).where(inArray(pointLogs.userId, this.userIds));
      await db.delete(aiTasks).where(inArray(aiTasks.userId, this.userIds));
      await db.delete(userSessions).where(inArray(userSessions.userId, this.userIds));
      await db.delete(users).where(inArray(users.id, this.userIds));
    }
    if (this.adminIds.length || this.adminKeys.length) {
      const sessionAdminIds = [...this.adminKeys, ...this.adminIds.map(String)];
      await db.delete(adminSessions).where(inArray(adminSessions.adminId, sessionAdminIds));
      await db.delete(auditLogs).where(inArray(auditLogs.adminId, sessionAdminIds));
    }
    if (this.adminIds.length) {
      await db.delete(adminAccounts).where(inArray(adminAccounts.id, this.adminIds));
    }
    if (this.agentRowIds.length) {
      await db.delete(agentProfiles).where(inArray(agentProfiles.id, this.agentRowIds));
    }
    if (this.packageIds.length) {
      await db.delete(packageExtras).where(inArray(packageExtras.packageId, this.packageIds));
      await db.delete(packages).where(inArray(packages.id, this.packageIds));
    }
    this.adminIds = [];
    this.adminKeys = [];
    this.agentRowIds = [];
    this.userIds = [];
    this.packageIds = [];
    this.endpointIds = [];
    this.skillIds = [];
    this.dictionaryIds = [];
    this.runIds = [];
    this.scenarioIds = [];
    this.imageProjectIds = [];
  }
}

/** 构造带 Bearer 管理员 Token 的本地请求。 */
export function adminRequest(
  path: string,
  token: string,
  options: { method?: string; body?: unknown } = {},
): Request {
  const headers: Record<string, string> = {
    Accept: "application/json",
    Authorization: `Bearer ${token}`,
  };
  let payload: string | undefined;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(options.body);
  }
  return new Request(`http://local${path}`, {
    method: options.method ?? "GET",
    headers,
    body: payload,
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
