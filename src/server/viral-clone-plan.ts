import { and, desc, eq, sql } from "drizzle-orm";

import {
  VIRAL_CLONE_PLAN_RECIPE,
  VIRAL_CLONE_PLAN_VERSION,
  defaultViralClonePlan,
  normalizeViralClonePlan,
  viralClonePlanReadiness,
  type ViralClonePlanIssue,
  type ViralClonePlanView,
} from "@/lib/viral-clone-plan";
import { getReverseTask } from "@/server/creations";
import { db } from "@/server/db";
import { runs } from "@/server/db/schema";
import { findInsightBySource, getInsightShotTimeline } from "@/server/insights";
import { listProducts } from "@/server/products";

export class ClonePlanError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400,
    readonly issues: ViralClonePlanIssue[] = [],
  ) {
    super(message);
    this.name = "ClonePlanError";
  }
}

async function loadPlanContext(userId: number, taskId: number) {
  let task;
  try {
    task = await getReverseTask(userId, taskId);
  } catch {
    throw new ClonePlanError("解析记录不存在", 404);
  }
  const insight = await findInsightBySource(userId, task.source_url);
  if (!insight) {
    throw new ClonePlanError("该解析记录还没有分镜理解，请先生成分镜理解", 404);
  }
  const timeline = await getInsightShotTimeline(userId, insight.id);
  const base = defaultViralClonePlan({
    taskId: task.id,
    insightId: insight.id,
    sourceUrl: task.source_url,
    platform: task.platform,
    payload: insight.payload,
    shots: timeline.shots,
  });
  const products = await listProducts(userId, { limit: 200 });
  return { task, insight, base, products };
}

async function findPlanRun(userId: number, taskId: number) {
  const [row] = await db
    .select()
    .from(runs)
    .where(
      and(
        eq(runs.userId, userId),
        eq(runs.recipeKey, VIRAL_CLONE_PLAN_RECIPE),
        sql`${runs.inputs}->>'task_id' = ${String(taskId)}`,
      ),
    )
    .orderBy(desc(runs.updateTime), desc(runs.id))
    .limit(1);
  return row ?? null;
}

type PlanContext = Awaited<ReturnType<typeof loadPlanContext>>;
type PlanRun = Awaited<ReturnType<typeof findPlanRun>>;

function assembleView(context: PlanContext, run: PlanRun): ViralClonePlanView {
  const savedPlan =
    run && run.inputs && typeof run.inputs === "object" && !Array.isArray(run.inputs)
      ? (run.inputs as Record<string, unknown>).plan
      : null;
  const { plan } = savedPlan
    ? normalizeViralClonePlan(savedPlan, context.base)
    : { plan: context.base };
  const issues = viralClonePlanReadiness(plan);
  const productExists =
    plan.product_id === null || context.products.some((item) => item.id === plan.product_id);
  return {
    task_id: context.task.id,
    insight_id: context.insight.id,
    insight_status: context.insight.status,
    source_url: context.task.source_url,
    platform: context.task.platform,
    plan: productExists ? plan : { ...plan, product_id: null },
    products: context.products.map((item) => ({
      id: item.id,
      title: item.title,
      status: item.status,
      cover_url: item.cover_url,
      selling_points: item.selling_points,
    })),
    run_id: run?.id ?? null,
    updated_at: run?.updateTime ? run.updateTime.toISOString() : null,
    saved: Boolean(run),
    ready: issues.length === 0,
    issues,
  };
}

export async function getViralClonePlan(
  userId: number,
  taskId: number,
): Promise<ViralClonePlanView> {
  const context = await loadPlanContext(userId, taskId);
  const run = await findPlanRun(userId, context.task.id);
  return assembleView(context, run);
}

export async function saveViralClonePlan(
  userId: number,
  taskId: number,
  value: unknown,
): Promise<ViralClonePlanView> {
  const context = await loadPlanContext(userId, taskId);
  const existing = await findPlanRun(userId, context.task.id);
  const savedPlan =
    existing && existing.inputs && typeof existing.inputs === "object" && !Array.isArray(existing.inputs)
      ? (existing.inputs as Record<string, unknown>).plan
      : null;
  const mergeBase = savedPlan
    ? normalizeViralClonePlan(savedPlan, context.base).plan
    : context.base;
  const { plan, issues } = normalizeViralClonePlan(value, mergeBase);
  if (issues.length) {
    throw new ClonePlanError(issues[0]?.message ?? "改写方案不合法", 400, issues);
  }
  if (
    plan.product_id !== null &&
    !context.products.some((item) => item.id === plan.product_id)
  ) {
    throw new ClonePlanError("所选商品不存在", 400, [
      { path: "product_id", message: "所选商品不存在" },
    ]);
  }

  const inputs = {
    task_id: context.task.id,
    insight_id: context.insight.id,
    insight_source_url: context.task.source_url,
    plan,
  };
  let run;
  if (existing) {
    const [row] = await db
      .update(runs)
      .set({
        productId: plan.product_id,
        inputs,
        updateTime: new Date(),
      })
      .where(and(eq(runs.id, existing.id), eq(runs.userId, userId)))
      .returning();
    run = row ?? null;
  } else {
    const [row] = await db
      .insert(runs)
      .values({
        userId,
        kind: "wizard",
        recipeKey: VIRAL_CLONE_PLAN_RECIPE,
        recipeVersion: VIRAL_CLONE_PLAN_VERSION,
        productId: plan.product_id,
        // 方案稿不是执行结果，用 draft 与 queued/running 的生产运行区分。
        status: "draft",
        inputs,
        updateTime: new Date(),
      })
      .returning();
    run = row ?? null;
  }
  if (!run) throw new ClonePlanError("方案保存失败", 400);
  return assembleView(context, run);
}
