import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GET as listRunsRoute } from "@/app/api/admin/runs/route";
import { POST as cancelRunRoute } from "@/app/api/admin/runs/[id]/cancel/route";
import { loginAdmin } from "@/server/admin-auth";
import {
  adminCancelRun,
  adminRetryRun,
  getAdminRunDetail,
  listAdminRuns,
} from "@/server/admin-runs";
import { db } from "@/server/db";
import {
  modelCalls,
  pointLogs,
  runSteps,
  runs,
  scenarios,
} from "@/server/db/schema";

import { TestContext, adminRequest } from "./helpers";

const ctx = new TestContext();
const runIds: number[] = [];
let userId = 0;
let cancelUserId = 0;
let scenarioId = 0;

const ids: Record<string, number> = {};
const stepIds: Record<string, number> = {};
const now = Date.now();
const HOUR = 60 * 60_000;

let editorToken = "";
let supportToken = "";

beforeAll(async () => {
  const user = await ctx.createUser("run_owner");
  userId = user.id;
  const cancelUser = await ctx.createUser("run_cancel");
  cancelUserId = cancelUser.id;

  const [scenario] = await db
    .insert(scenarios)
    .values({
      slug: ctx.name("run_scn"),
      title: "对账测试场景",
      status: "published",
      activeVersion: 1,
      updateTime: new Date(),
    })
    .returning();
  scenarioId = scenario.id;
  ctx.trackScenarioId(scenario.id);

  const inserted = await db
    .insert(runs)
    .values([
      {
        userId,
        kind: "scenario",
        scenarioId,
        status: "succeeded",
        estimatePoints: 10,
        actualPoints: 10,
        actualCost: "0.300000",
        startedAt: new Date(now - 10 * 60_000),
        finishedAt: new Date(now - 8 * 60_000),
        createTime: new Date(now - 10 * 60_000),
        updateTime: new Date(now - 8 * 60_000),
      },
      {
        userId,
        kind: "scenario",
        scenarioId,
        status: "failed",
        estimatePoints: 5,
        actualPoints: 0,
        actualCost: "0",
        error: "计费矩阵未配置 test_key 的价格",
        startedAt: new Date(now - 30 * 60_000),
        finishedAt: new Date(now - 25 * 60_000),
        createTime: new Date(now - 30 * 60_000),
        updateTime: new Date(now - 25 * 60_000),
      },
      {
        userId,
        kind: "scenario",
        scenarioId,
        status: "running",
        estimatePoints: 4,
        actualPoints: 4,
        actualCost: "0",
        startedAt: new Date(now - 3 * HOUR),
        createTime: new Date(now - 3 * HOUR),
        updateTime: new Date(now - 2 * HOUR),
      },
      {
        userId,
        kind: "scenario",
        scenarioId,
        status: "succeeded",
        estimatePoints: 0,
        actualPoints: 0,
        actualCost: "0",
        startedAt: new Date(now - 60 * 60_000),
        finishedAt: new Date(now - 55 * 60_000),
        createTime: new Date(now - 60 * 60_000),
        updateTime: new Date(now - 55 * 60_000),
      },
      {
        userId,
        kind: "scenario",
        scenarioId,
        status: "failed",
        estimatePoints: 3,
        actualPoints: 3,
        actualCost: "0",
        error: "上游接口失败",
        startedAt: new Date(now - 40 * 60_000),
        finishedAt: new Date(now - 35 * 60_000),
        createTime: new Date(now - 40 * 60_000),
        updateTime: new Date(now - 35 * 60_000),
      },
      {
        userId,
        kind: "scenario",
        scenarioId,
        status: "running",
        estimatePoints: 6,
        actualPoints: 0,
        actualCost: "0",
        startedAt: new Date(now - 2 * HOUR),
        createTime: new Date(now - 2 * HOUR),
        updateTime: new Date(now - 10 * 60_000),
      },
      {
        userId: cancelUserId,
        kind: "scenario",
        scenarioId,
        status: "queued",
        estimatePoints: 2,
        actualPoints: 0,
        actualCost: "0",
        createTime: new Date(now - 5 * 60_000),
        updateTime: new Date(now - 5 * 60_000),
      },
    ])
    .returning({ id: runs.id });
  const keys = ["ok", "failed", "mismatch", "cost", "refund", "async", "cancel"];
  inserted.forEach((row, index) => {
    ids[keys[index]] = row.id;
  });
  runIds.push(...inserted.map((row) => row.id));
  inserted.forEach((row) => ctx.trackRunId(row.id));

  const steps = await db
    .insert(runSteps)
    .values([
      {
        runId: ids.ok,
        stepKey: "copy",
        orderIndex: 0,
        status: "succeeded",
        attempt: 1,
        chargedPoints: 4,
        estimatedPoints: 4,
        priceSnapshot: { billingKey: "copy", points: 4, configured: true },
        startedAt: new Date(now - 10 * 60_000),
        finishedAt: new Date(now - 9 * 60_000),
        updateTime: new Date(now - 9 * 60_000),
      },
      {
        runId: ids.ok,
        stepKey: "image",
        orderIndex: 1,
        status: "succeeded",
        attempt: 1,
        chargedPoints: 6,
        estimatedPoints: 6,
        priceSnapshot: { billingKey: "image", points: 6, configured: true },
        startedAt: new Date(now - 9 * 60_000),
        finishedAt: new Date(now - 8 * 60_000),
        updateTime: new Date(now - 8 * 60_000),
      },
      {
        runId: ids.failed,
        stepKey: "copy",
        orderIndex: 0,
        status: "failed",
        attempt: 1,
        chargedPoints: 5,
        refundedPoints: 5,
        estimatedPoints: 5,
        errorKind: "BILLING_NOT_CONFIGURED",
        error: "计费矩阵未配置 test_key 的价格",
        priceSnapshot: { billingKey: "test_key", points: 5, configured: false },
        startedAt: new Date(now - 30 * 60_000),
        finishedAt: new Date(now - 25 * 60_000),
        updateTime: new Date(now - 25 * 60_000),
      },
      {
        runId: ids.mismatch,
        stepKey: "copy",
        orderIndex: 0,
        status: "succeeded",
        attempt: 1,
        chargedPoints: 4,
        estimatedPoints: 4,
        priceSnapshot: { billingKey: "", points: 4, configured: false },
        startedAt: new Date(now - 3 * HOUR),
        finishedAt: new Date(now - 3 * HOUR + 60_000),
        updateTime: new Date(now - 3 * HOUR + 60_000),
      },
      {
        runId: ids.cost,
        stepKey: "video",
        orderIndex: 0,
        status: "succeeded",
        attempt: 1,
        chargedPoints: 0,
        estimatedPoints: 0,
        priceSnapshot: {},
        startedAt: new Date(now - 60 * 60_000),
        finishedAt: new Date(now - 55 * 60_000),
        updateTime: new Date(now - 55 * 60_000),
      },
      {
        runId: ids.refund,
        stepKey: "copy",
        orderIndex: 0,
        status: "failed",
        attempt: 1,
        chargedPoints: 3,
        refundedPoints: 0,
        estimatedPoints: 3,
        errorKind: "PROVIDER_ERROR",
        error: "上游接口失败",
        priceSnapshot: { billingKey: "copy", points: 3, configured: true },
        startedAt: new Date(now - 40 * 60_000),
        finishedAt: new Date(now - 35 * 60_000),
        updateTime: new Date(now - 35 * 60_000),
      },
      {
        runId: ids.async,
        stepKey: "image",
        orderIndex: 0,
        status: "waiting_async",
        attempt: 1,
        chargedPoints: 0,
        estimatedPoints: 0,
        priceSnapshot: {},
        startedAt: new Date(now - 2 * HOUR),
        updateTime: new Date(now - 2 * HOUR),
      },
      {
        runId: ids.cancel,
        stepKey: "copy",
        orderIndex: 0,
        status: "pending",
        attempt: 1,
        chargedPoints: 0,
        estimatedPoints: 2,
        priceSnapshot: {},
        updateTime: new Date(now - 5 * 60_000),
      },
    ])
    .returning({ id: runSteps.id, runId: runSteps.runId, stepKey: runSteps.stepKey });
  steps.forEach((row) => {
    stepIds[`${row.runId}:${row.stepKey}`] = row.id;
  });

  await db.insert(pointLogs).values([
    {
      userId,
      scene: "run_charge",
      entryType: "charge",
      runId: ids.ok,
      runStepId: stepIds[`${ids.ok}:copy`],
      idempotencyKey: `run-step-${stepIds[`${ids.ok}:copy`]}-a1-charge`,
      points: -4,
    },
    {
      userId,
      scene: "run_charge",
      entryType: "charge",
      runId: ids.ok,
      runStepId: stepIds[`${ids.ok}:image`],
      idempotencyKey: `run-step-${stepIds[`${ids.ok}:image`]}-a1-charge`,
      points: -6,
    },
    {
      userId,
      scene: "run_charge",
      entryType: "charge",
      runId: ids.failed,
      runStepId: stepIds[`${ids.failed}:copy`],
      idempotencyKey: `run-step-${stepIds[`${ids.failed}:copy`]}-a1-charge`,
      points: -5,
    },
    {
      userId,
      scene: "run_refund",
      entryType: "refund",
      runId: ids.failed,
      runStepId: stepIds[`${ids.failed}:copy`],
      idempotencyKey: `run-step-${stepIds[`${ids.failed}:copy`]}-a1-refund`,
      points: 5,
    },
    {
      userId,
      scene: "run_charge",
      entryType: "charge",
      runId: ids.refund,
      runStepId: stepIds[`${ids.refund}:copy`],
      idempotencyKey: `run-step-${stepIds[`${ids.refund}:copy`]}-a1-charge`,
      points: -3,
    },
  ]);

  await db.insert(modelCalls).values([
    {
      userId,
      runId: ids.ok,
      stepKey: "copy",
      runStepId: stepIds[`${ids.ok}:copy`],
      capability: "text.generate",
      provider: "test",
      model: "text-1",
      rawCost: "0.100000",
      latencyMs: 1200,
    },
    {
      userId,
      runId: ids.ok,
      stepKey: "image",
      runStepId: stepIds[`${ids.ok}:image`],
      capability: "image.generate",
      provider: "test",
      model: "image-1",
      rawCost: "0.200000",
      latencyMs: 3200,
    },
    {
      userId,
      runId: ids.cost,
      stepKey: "video",
      runStepId: stepIds[`${ids.cost}:video`],
      capability: "video.generate",
      provider: "test",
      model: "video-1",
      rawCost: "0.500000",
      latencyMs: 5200,
    },
  ]);

  const editor = await ctx.createAdmin("editor");
  editorToken = (
    await loginAdmin({ username: editor.username, password: editor.password })
  ).token;
  const support = await ctx.createAdmin("support");
  supportToken = (
    await loginAdmin({ username: support.username, password: support.password })
  ).token;
}, 120_000);

afterAll(async () => {
  if (runIds.length) {
    await db.delete(modelCalls).where(inArray(modelCalls.runId, runIds));
  }
  await ctx.cleanup();
});

describe("后台运行监控与对账", () => {
  it("按用户筛选返回运行列表与指标", async () => {
    const result = await listAdminRuns({ userId, pageSize: 50 });
    expect(result.total).toBe(6);
    expect(result.metrics.scannedRuns).toBe(6);
    expect(result.metrics.truncated).toBe(false);
    expect(result.metrics.settledRuns).toBe(4);
    expect(result.metrics.succeededRuns).toBe(2);
    expect(result.metrics.successRate).toBeCloseTo(0.5, 6);
    expect(result.metrics.stepTotal).toBe(7);
    expect(result.metrics.stepSucceeded).toBe(4);
    expect(result.metrics.stepSuccessRate).toBeCloseTo(4 / 7, 6);
    expect(result.metrics.billingMissingSteps).toBe(2);
    expect(result.metrics.asyncTimeoutSteps).toBe(1);
    expect(result.metrics.pointsCharged).toBe(22);
    expect(result.metrics.pointsRefunded).toBe(5);
    expect(result.metrics.flaggedRuns).toBe(5);

    const byId = new Map(result.items.map((item) => [item.id, item]));
    expect(byId.get(ids.ok)?.anomalies).toEqual([]);
    expect(byId.get(ids.failed)?.anomalies).toEqual(["failed", "billing_unconfigured"]);
    expect(byId.get(ids.failed)?.errorKind).toBe("billing");
    expect(byId.get(ids.mismatch)?.anomalies).toEqual(
      expect.arrayContaining(["stuck", "points_mismatch", "billing_unconfigured"]),
    );
    expect(byId.get(ids.cost)?.anomalies).toEqual(["cost_mismatch"]);
    expect(byId.get(ids.refund)?.anomalies).toEqual(["failed", "refund_missing"]);
    expect(byId.get(ids.async)?.anomalies).toEqual(["async_timeout"]);
  }, 60_000);

  it("支持场景、时间、状态与只看异常筛选", async () => {
    const byScenario = await listAdminRuns({ scenarioId, pageSize: 50 });
    expect(byScenario.total).toBe(7);

    const byStatus = await listAdminRuns({ userId, status: "failed" });
    expect(byStatus.total).toBe(2);

    const future = new Date(now + 24 * HOUR);
    const empty = await listAdminRuns({ userId, from: future });
    expect(empty.total).toBe(0);
    expect(empty.items).toHaveLength(0);

    const anomalies = await listAdminRuns({ userId, anomalyOnly: true, pageSize: 50 });
    expect(anomalies.total).toBe(5);
    expect(anomalies.items.map((item) => item.id).sort((a, b) => a - b)).toEqual(
      [ids.failed, ids.mismatch, ids.cost, ids.refund, ids.async].sort((a, b) => a - b),
    );
  }, 60_000);

  it("详情返回步骤时间线、模型调用、流水与对账结果", async () => {
    const detail = await getAdminRunDetail(ids.ok);
    expect(detail.run.status).toBe("succeeded");
    expect(detail.run.actualPoints).toBe(10);
    expect(detail.steps).toHaveLength(2);
    expect(detail.steps[0].stepKey).toBe("copy");
    expect(detail.steps[0].ledger.ok).toBe(true);
    expect(detail.steps[0].modelCalls).toHaveLength(1);
    expect(detail.steps[1].modelCalls[0].rawCost).toBe("0.200000");
    expect(detail.pointLogs).toHaveLength(2);
    expect(detail.reconciliation).toMatchObject({
      actualPoints: 10,
      ledgerCharged: 10,
      ledgerRefunded: 0,
      ledgerNet: 10,
      pointsOk: true,
      modelCost: 0.3,
      costOk: true,
    });
    expect(detail.anomalies).toEqual([]);

    const mismatch = await getAdminRunDetail(ids.mismatch);
    expect(mismatch.reconciliation.pointsOk).toBe(false);
    expect(mismatch.anomalies).toEqual(
      expect.arrayContaining(["points_mismatch", "billing_unconfigured", "stuck"]),
    );

    const cost = await getAdminRunDetail(ids.cost);
    expect(cost.reconciliation.costOk).toBe(false);
    expect(cost.reconciliation.modelCost).toBe(0.5);
    expect(cost.anomalies).toEqual(["cost_mismatch"]);
  }, 60_000);

  it("管理员可取消排队运行，失败步骤不存在时不误触发重试", async () => {
    const canceled = await adminCancelRun(ids.cancel);
    expect(canceled.run.status).toBe("canceled");
    expect(canceled.steps[0].status).toBe("canceled");

    await expect(adminRetryRun(ids.ok)).rejects.toMatchObject({ status: 400 });
  }, 60_000);

  it("runs 接口按 runs:view / runs:cancel 权限放行或拒绝", async () => {
    const listResponse = await listRunsRoute(adminRequest("/api/admin/runs", editorToken));
    expect(listResponse.status).toBe(200);
    const listBody = (await listResponse.json()) as { code: number; data: { total: number } };
    expect(listBody.code).toBe(0);
    expect(typeof listBody.data.total).toBe("number");

    const cancelResponse = await cancelRunRoute(
      adminRequest(`/api/admin/runs/${ids.cancel}`, supportToken, {
        method: "POST",
        body: {},
      }),
      { params: Promise.resolve({ id: String(ids.cancel) }) },
    );
    expect(cancelResponse.status).toBe(403);

    const anonymous = await listRunsRoute(adminRequest("/api/admin/runs", "bad-token"));
    expect(anonymous.status).toBe(401);
  }, 60_000);
});
