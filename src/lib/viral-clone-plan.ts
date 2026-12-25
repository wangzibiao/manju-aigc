import type { ViralInsightV1 } from "@/lib/viral-insight";

export const VIRAL_CLONE_PLAN_RECIPE = "video:viral_clone_plan";
export const VIRAL_CLONE_PLAN_VERSION = "1";

export type ViralClonePlanShot = {
  index: number;
  start: number;
  end: number;
  shot_size: string;
  visual: string;
  role: string;
  original_narration: string;
  script: string;
  text_overlay: string;
  selling_points: string[];
  keep: boolean;
};

export type ViralClonePlan = {
  task_id: number;
  insight_id: number;
  source_url: string;
  platform: string;
  product_id: number | null;
  keep: string[];
  replace: string[];
  selling_points: string[];
  notes: string;
  shots: ViralClonePlanShot[];
};

export type ViralCloneProductOption = {
  id: number;
  title: string;
  status: string;
  cover_url: string;
  selling_points: string[];
};

export type ViralClonePlanView = {
  task_id: number;
  insight_id: number;
  insight_status: string;
  source_url: string;
  platform: string;
  plan: ViralClonePlan;
  products: ViralCloneProductOption[];
  run_id: number | null;
  updated_at: string | null;
  saved: boolean;
  ready: boolean;
  issues: string[];
};

export type ViralClonePlanIssue = {
  path: string;
  message: string;
};

export type InsightShotSource = {
  index: number;
  start: number;
  end: number;
  shot_size: string;
  visual: string;
  role: string;
  text_overlay: string;
  narration: string;
};

const MAX_LIST_ITEMS = 20;
const MAX_ITEM_LENGTH = 60;
const MAX_SHOT_POINTS = 6;
const MAX_SHOTS = 60;
const MAX_SCRIPT_LENGTH = 600;
const MAX_OVERLAY_LENGTH = 120;
const MAX_ROLE_LENGTH = 40;
const MAX_NOTES_LENGTH = 1000;

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function textList(value: unknown, maxItems = MAX_LIST_ITEMS): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    const entry = text(item, MAX_ITEM_LENGTH);
    if (!entry || seen.has(entry)) continue;
    seen.add(entry);
    out.push(entry);
    if (out.length >= maxItems) break;
  }
  return out;
}

function numberValue(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function defaultViralClonePlan(input: {
  taskId: number;
  insightId: number;
  sourceUrl: string;
  platform: string;
  payload: ViralInsightV1;
  shots: InsightShotSource[];
}): ViralClonePlan {
  const transfer = input.payload.product_transfer;
  return {
    task_id: input.taskId,
    insight_id: input.insightId,
    source_url: input.sourceUrl,
    platform: input.platform,
    product_id: null,
    keep: textList(transfer?.keep),
    replace: textList(transfer?.replace),
    selling_points: [],
    notes: "",
    shots: input.shots.slice(0, MAX_SHOTS).map((shot) => ({
      index: shot.index,
      start: numberValue(shot.start, 0),
      end: numberValue(shot.end, numberValue(shot.start, 0)),
      shot_size: text(shot.shot_size, 20),
      visual: text(shot.visual, 300),
      role: text(shot.role, MAX_ROLE_LENGTH),
      original_narration: text(shot.narration, MAX_SCRIPT_LENGTH),
      script: "",
      text_overlay: text(shot.text_overlay, MAX_OVERLAY_LENGTH),
      selling_points: [],
      keep: true,
    })),
  };
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function normalizeViralClonePlan(
  value: unknown,
  base: ViralClonePlan,
): { plan: ViralClonePlan; issues: ViralClonePlanIssue[] } {
  const issues: ViralClonePlanIssue[] = [];
  const raw = asObject(value);
  const baseIndexes = new Set(base.shots.map((shot) => shot.index));

  const keep = raw.keep === undefined ? base.keep : textList(raw.keep);
  const replace = raw.replace === undefined ? base.replace : textList(raw.replace);
  const sellingPoints = raw.selling_points === undefined ? base.selling_points : textList(raw.selling_points);
  const notes = raw.notes === undefined ? base.notes : text(raw.notes, MAX_NOTES_LENGTH);

  let productId = base.product_id;
  if (Object.prototype.hasOwnProperty.call(raw, "product_id")) {
    if (raw.product_id === null || raw.product_id === "") {
      productId = null;
    } else {
      const parsed = Number(raw.product_id);
      if (Number.isInteger(parsed) && parsed > 0) {
        productId = parsed;
      } else {
        issues.push({ path: "product_id", message: "商品 ID 不合法" });
      }
    }
  }

  const shotInputs = new Map<number, Record<string, unknown>>();
  if (raw.shots !== undefined) {
    if (!Array.isArray(raw.shots)) {
      issues.push({ path: "shots", message: "分镜必须是数组" });
    } else {
      for (const item of raw.shots) {
        const shot = asObject(item);
        const index = Number(shot.index);
        if (!Number.isInteger(index)) {
          issues.push({ path: "shots", message: "分镜缺少序号" });
          continue;
        }
        if (!baseIndexes.has(index)) {
          issues.push({ path: `shots.${index}`, message: `分镜 ${index} 不在原片分镜表中` });
          continue;
        }
        if (shotInputs.has(index)) {
          issues.push({ path: `shots.${index}`, message: `分镜 ${index} 重复提交` });
          continue;
        }
        shotInputs.set(index, shot);
      }
    }
  }

  const shots = base.shots.map((shot) => {
    const input = shotInputs.get(shot.index);
    if (!input) return shot;
    const script =
      input.script === undefined ? shot.script : text(input.script, MAX_SCRIPT_LENGTH);
    const overlay =
      input.text_overlay === undefined
        ? shot.text_overlay
        : text(input.text_overlay, MAX_OVERLAY_LENGTH);
    const role = input.role === undefined ? shot.role : text(input.role, MAX_ROLE_LENGTH);
    const points = (
      input.selling_points === undefined
        ? shot.selling_points
        : textList(input.selling_points, MAX_SHOT_POINTS)
    ).filter((point) => sellingPoints.includes(point));
    if (
      input.selling_points !== undefined &&
      Array.isArray(input.selling_points) &&
      points.length !== textList(input.selling_points, MAX_SHOT_POINTS).length
    ) {
      issues.push({
        path: `shots.${shot.index}.selling_points`,
        message: `分镜 ${shot.index} 的卖点需先在方案卖点中维护`,
      });
    }
    return {
      ...shot,
      script,
      text_overlay: overlay,
      role,
      selling_points: points,
      keep: input.keep === undefined ? shot.keep : input.keep !== false,
    };
  });

  return {
    plan: {
      ...base,
      product_id: productId,
      keep,
      replace,
      selling_points: sellingPoints,
      notes,
      shots,
    },
    issues,
  };
}

export function viralClonePlanReadiness(plan: ViralClonePlan): string[] {
  const issues: string[] = [];
  if (!plan.keep.length) issues.push("至少保留一项原片结构");
  if (!plan.replace.length) issues.push("至少填写一项替换目标");
  if (!plan.shots.length) issues.push("原片还没有可用分镜");
  if (plan.shots.length && plan.shots.every((shot) => !shot.script.trim())) {
    issues.push("逐镜脚本还是空的");
  }
  return issues;
}
