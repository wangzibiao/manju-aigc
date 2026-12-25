import { asc, eq } from "drizzle-orm";

import {
  calculateBillingPoints,
  cloneBillingDynamicRules,
  defaultBillingDynamicRules,
  normalizeBillingDynamicRules,
  type BillingDynamicRules,
  type BillingUsageSummary,
} from "@/server/billing-dynamic";
import type { CostUsage } from "@/server/cost-pricing";
import { db } from "@/server/db";
import { apiMethods } from "@/server/db/schema";
import {
  calculateMethodPoints,
  methodPricingFromRow,
  type MethodPricing,
} from "@/server/method-pricing";
import { adjustUserPoints } from "@/server/user-store";

/**
 * 画布节点计费：只有真正调用模型的节点收费，本地算力节点（裁切/转换/条件等）为 0。
 * 场景名与 api_methods.key 对齐；表里没有配置时使用与前台一致的兜底点数。
 */
export const WORKFLOW_BILLING_SCENES: Record<string, { scene: string; fallback: number }> = {
  llm_text: { scene: "copy_generate", fallback: 10 },
  image_understand: { scene: "vision_analyze", fallback: 10 },
  image_generate: { scene: "image_generate", fallback: 8 },
  video_generate: { scene: "video_generate", fallback: 60 },
};

type EstimateNode = { id: number; type: string; meta?: unknown };
type EstimateEdge = { sourceNodeId: number; targetNodeId: number };

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Math.round(Number(value));
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

/** 按节点类型与配置构造计费用量；LLM/视觉无 Token 时走基础点兜底。 */
export function workflowNodeUsage(
  nodeType: string,
  meta?: Record<string, unknown>,
  usage?: BillingUsageSummary | null,
): CostUsage {
  const summary = usage ?? null;
  const tokenUsage: CostUsage = summary
    ? {
        inputTokens: summary.inputTokens,
        outputTokens: summary.outputTokens,
        cacheHitTokens: summary.cacheHitTokens,
        cacheMissTokens: summary.cacheMissTokens,
      }
    : {};
  switch (nodeType) {
    case "image_generate": {
      const count = clampNumber(meta?.count, 1, 1, 4);
      return {
        resolution: String(meta?.resolution ?? "2k"),
        images: count,
        units: count,
        unitLabel: "image",
      };
    }
    case "video_generate": {
      const seconds = clampNumber(meta?.duration, 5, 2, 30);
      return {
        resolution: String(meta?.resolution ?? "720p"),
        seconds,
        units: seconds,
        unitLabel: "second",
      };
    }
    case "llm_text":
    case "image_understand":
      return summary
        ? { ...tokenUsage, units: Math.max(1, summary.calls), unitLabel: "call" }
        : { units: 1, unitLabel: "call" };
    default:
      return { units: 1, unitLabel: "call" };
  }
}

export function workflowNodePoints(
  nodeType: string,
  points: Map<string, number>,
  meta?: Record<string, unknown>,
  pricings?: Map<string, MethodPricing>,
): number {
  const rule = WORKFLOW_BILLING_SCENES[nodeType];
  if (!rule) return 0;
  // 视频未选服务商时走本地占位，不产生外部消耗
  if (nodeType === "video_generate" && !String(meta?.provider ?? "").trim()) return 0;
  const pricing = pricings?.get(rule.scene);
  if (pricing) {
    const calculation = calculateMethodPoints(pricing, workflowNodeUsage(nodeType, meta));
    return Math.max(0, calculation.points);
  }
  const configured = points.get(rule.scene);
  return Math.max(0, Math.round(configured ?? rule.fallback));
}

/** 接口方法完整售价配置（档位/Token/动态倍率），供画布节点扣点与估算按真实规则计算。 */
export async function loadBillingPricing(): Promise<Map<string, MethodPricing>> {
  try {
    const rows = await db
      .select({
        key: apiMethods.key,
        billingMode: apiMethods.billingMode,
        point: apiMethods.point,
        unit: apiMethods.unit,
        priceTiers: apiMethods.priceTiers,
        priceRules: apiMethods.priceRules,
        dynamicRules: apiMethods.dynamicRules,
      })
      .from(apiMethods)
      .where(eq(apiMethods.status, 1))
      .orderBy(asc(apiMethods.id));
    const map = new Map<string, MethodPricing>();
    for (const row of rows) {
      map.set(row.key.trim().toLowerCase(), methodPricingFromRow(row));
    }
    return map;
  } catch {
    return new Map();
  }
}

export async function loadBillingPoints(): Promise<Map<string, number>> {
  try {
    const rows = await db
      .select({ tool: apiMethods.key, points: apiMethods.point })
      .from(apiMethods)
      .where(eq(apiMethods.status, 1))
      .orderBy(asc(apiMethods.id));
    const map = new Map<string, number>();
    for (const row of rows) map.set(row.tool.trim().toLowerCase(), Math.max(0, row.points));
    return map;
  } catch {
    return new Map();
  }
}

/** 后台接口方法定价里每个场景的动态倍率规则；未配置的场景使用默认关闭规则。 */
export async function loadBillingDynamicRules(): Promise<Map<string, BillingDynamicRules>> {
  try {
    const rows = await db
      .select({ tool: apiMethods.key, dynamicRules: apiMethods.dynamicRules })
      .from(apiMethods)
      .where(eq(apiMethods.status, 1))
      .orderBy(asc(apiMethods.id));
    const map = new Map<string, BillingDynamicRules>();
    for (const row of rows) {
      map.set(
        row.tool.trim().toLowerCase(),
        cloneBillingDynamicRules(normalizeBillingDynamicRules(row.dynamicRules)),
      );
    }
    return map;
  } catch {
    return new Map();
  }
}

function loopCount(node: EstimateNode): number {
  const meta = (node.meta as Record<string, unknown>) ?? {};
  const value = Math.round(Number(meta.count ?? 2));
  if (!Number.isFinite(value)) return 2;
  return Math.max(1, Math.min(8, value));
}

/**
 * 估算一次运行的预计点数：目标节点的祖先闭包（含循环下游），
 * 循环内的节点按循环次数放大。条件分支无法静态判断，按都执行估算。
 */
export function estimateWorkflowPoints(
  nodes: EstimateNode[],
  edges: EstimateEdge[],
  points: Map<string, number>,
  targetIds?: number[],
  pricings?: Map<string, MethodPricing>,
): number {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const incoming = new Map<number, number[]>();
  const outgoing = new Map<number, number[]>();
  for (const edge of edges) {
    incoming.set(edge.targetNodeId, [...(incoming.get(edge.targetNodeId) ?? []), edge.sourceNodeId]);
    outgoing.set(edge.sourceNodeId, [...(outgoing.get(edge.sourceNodeId) ?? []), edge.targetNodeId]);
  }

  const downstream = (id: number): number[] => {
    const seen = new Set<number>();
    const stack = [...(outgoing.get(id) ?? [])];
    while (stack.length) {
      const current = stack.pop()!;
      if (seen.has(current)) continue;
      seen.add(current);
      (outgoing.get(current) ?? []).forEach((next) => stack.push(next));
    }
    return Array.from(seen);
  };

  const targets =
    targetIds && targetIds.length ? targetIds.filter((id) => byId.has(id)) : Array.from(byId.keys());
  const closure = new Set<number>();
  const stack = [...targets];
  while (stack.length) {
    const id = stack.pop()!;
    if (closure.has(id)) continue;
    closure.add(id);
    (incoming.get(id) ?? []).forEach((source) => stack.push(source));
    if (byId.get(id)?.type === "loop") downstream(id).forEach((value) => stack.push(value));
  }

  const multipliers = new Map<number, number>();
  for (const id of Array.from(closure)) {
    const node = byId.get(id);
    if (node?.type !== "loop") continue;
    const count = loopCount(node);
    downstream(id).forEach((value) => {
      if (!closure.has(value)) return;
      multipliers.set(value, (multipliers.get(value) ?? 1) * count);
    });
  }

  let total = 0;
  for (const id of Array.from(closure)) {
    const node = byId.get(id);
    if (!node) continue;
    const base = workflowNodePoints(
      node.type,
      points,
      (node.meta as Record<string, unknown>) ?? {},
      pricings,
    );
    if (!base) continue;
    total += base * (multipliers.get(id) ?? 1);
  }
  return total;
}

export async function chargeWorkflowNode(input: {
  userId: number;
  projectId: number;
  nodeId: number;
  nodeType: string;
  nodeTitle: string;
  points: Map<string, number>;
  rules?: Map<string, BillingDynamicRules>;
  pricings?: Map<string, MethodPricing>;
  meta?: Record<string, unknown>;
  usage?: BillingUsageSummary | null;
  at?: Date;
}): Promise<number> {
  const rule = WORKFLOW_BILLING_SCENES[input.nodeType];
  if (input.nodeType === "video_generate" && !String(input.meta?.provider ?? "").trim()) return 0;
  const at = input.at ?? new Date();
  const pricing = rule ? input.pricings?.get(rule.scene) : undefined;
  let amount = 0;
  let peakFactor = 1;
  let isPeak = false;
  let cacheHitRatio = 0;
  if (pricing) {
    const calculation = calculateMethodPoints(
      pricing,
      workflowNodeUsage(input.nodeType, input.meta, input.usage),
      at,
    );
    amount = calculation.points;
    peakFactor = calculation.peakFactor;
    isPeak = calculation.isPeak;
    cacheHitRatio = calculation.cacheHitRatio;
  } else {
    const basePoints = workflowNodePoints(input.nodeType, input.points);
    if (!basePoints) return 0;
    const dynamicRules = rule
      ? (input.rules?.get(rule.scene.toLowerCase()) ?? defaultBillingDynamicRules())
      : defaultBillingDynamicRules();
    const calculation = calculateBillingPoints({
      basePoints,
      rules: dynamicRules,
      at,
      usage: input.usage,
      rounding: "round",
    });
    amount = calculation.points;
    peakFactor = calculation.peakFactor;
    isPeak = calculation.isPeak;
    cacheHitRatio = calculation.cacheHitRatio;
  }
  if (!amount) return 0;
  const detailParts: string[] = [];
  if (isPeak) detailParts.push(`峰时 ×${peakFactor}`);
  if (cacheHitRatio > 0) {
    detailParts.push(`缓存命中 ${(cacheHitRatio * 100).toFixed(1)}%`);
  }
  const detail = detailParts.length ? `（${detailParts.join("，")}）` : "";
  await adjustUserPoints({
    userId: input.userId,
    points: -amount,
    scene: `workflow:${input.nodeType}`,
    refType: "workflow_node",
    refId: `${input.projectId}:${input.nodeId}`,
    remark: `工作流「${input.nodeTitle || input.nodeType}」消耗${detail}`,
  });
  return amount;
}
