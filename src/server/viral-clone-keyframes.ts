import { and, desc, eq, sql } from "drizzle-orm";

import {
  KEYFRAME_CANDIDATES_PER_SHOT,
  KEYFRAME_NEGATIVE_PROMPT,
  VIRAL_CLONE_KEYFRAME_RECIPE,
  VIRAL_CLONE_KEYFRAME_SHOT_RECIPE,
  VIRAL_CLONE_KEYFRAME_VERSION,
  buildKeyframePrompt,
  keyframeShotSignature,
  keyframeShotSnapshot,
  type KeyframeCandidate,
  type KeyframeShot,
  type KeyframeShotStatus,
  type ViralCloneKeyframeView,
} from "@/lib/viral-clone-keyframes";
import type { ViralClonePlan, ViralClonePlanShot } from "@/lib/viral-clone-plan";
import { createGeneration, getGenerationStatus } from "@/server/creations";
import { db } from "@/server/db";
import { runs } from "@/server/db/schema";
import { getInsight } from "@/server/insights";
import { getProduct } from "@/server/products";
import { productImageReferenceUrls } from "@/server/production/media";
import { ClonePlanError, getViralClonePlan } from "@/server/viral-clone-plan";
import { loadBillingPoints } from "@/server/workflow-billing";

const TERMINAL_STATES = new Set(["succeeded", "failed", "canceled", "expired"]);

export class KeyframeError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
    this.name = "KeyframeError";
  }
}

type KeyframeStoredShot = ReturnType<typeof keyframeShotSnapshot> & {
  prompt: string;
  signature: string;
  status: KeyframeShotStatus;
  selected_task_id: number | null;
  keyframe_url: string;
  candidates: KeyframeCandidate[];
  error: string;
};

type KeyframeOutput = {
  task_id: number;
  plan_run_id: number;
  insight_id: number;
  product_id: number;
  product_title: string;
  reference_urls: string[];
  points_per_image: number;
  candidates_per_shot: number;
  style_palette: string;
  shots: KeyframeStoredShot[];
};

type KeyframeContext = {
  taskId: number;
  planRunId: number;
  insightId: number;
  plan: ViralClonePlan;
  productId: number;
  productTitle: string;
  sellingPoints: string[];
  coverUrl: string;
  referenceUrls: string[];
  pointsPerImage: number;
  palette: string;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function candidateOf(value: unknown): KeyframeCandidate | null {
  const raw = asRecord(value);
  const taskId = Number(raw.task_id);
  if (!Number.isSafeInteger(taskId) || taskId <= 0) return null;
  return {
    task_id: taskId,
    url: typeof raw.url === "string" ? raw.url : "",
    state: typeof raw.state === "string" ? raw.state : "running",
    at: Number.isFinite(Number(raw.at)) ? Number(raw.at) : Math.floor(Date.now() / 1000),
    variant: Number.isFinite(Number(raw.variant)) ? Number(raw.variant) : 1,
  };
}

function statusOf(value: unknown): KeyframeShotStatus {
  return value === "generating" || value === "succeeded" || value === "failed"
    ? value
    : "pending";
}

function shotFromStored(value: unknown): KeyframeStoredShot | null {
  const raw = asRecord(value);
  const index = Number(raw.index);
  if (!Number.isSafeInteger(index) || index <= 0) return null;
  const candidates = Array.isArray(raw.candidates)
    ? raw.candidates
        .map(candidateOf)
        .filter((item): item is KeyframeCandidate => Boolean(item))
    : [];
  return {
    index,
    start: Number(raw.start) || 0,
    end: Number(raw.end) || 0,
    shot_size: typeof raw.shot_size === "string" ? raw.shot_size : "",
    role: typeof raw.role === "string" ? raw.role : "",
    visual: typeof raw.visual === "string" ? raw.visual : "",
    script: typeof raw.script === "string" ? raw.script : "",
    text_overlay: typeof raw.text_overlay === "string" ? raw.text_overlay : "",
    prompt: typeof raw.prompt === "string" ? raw.prompt : "",
    signature: typeof raw.signature === "string" ? raw.signature : "",
    status: statusOf(raw.status),
    selected_task_id:
      Number.isSafeInteger(Number(raw.selected_task_id)) && Number(raw.selected_task_id) > 0
        ? Number(raw.selected_task_id)
        : null,
    keyframe_url: typeof raw.keyframe_url === "string" ? raw.keyframe_url : "",
    candidates,
    error: typeof raw.error === "string" ? raw.error : "",
  };
}

function outputOf(row: typeof runs.$inferSelect): KeyframeOutput & { shots: KeyframeStoredShot[] } {
  const raw = asRecord(row.output);
  return {
    task_id: Number(raw.task_id) || 0,
    plan_run_id: Number(raw.plan_run_id) || 0,
    insight_id: Number(raw.insight_id) || 0,
    product_id: Number(raw.product_id) || 0,
    product_title: typeof raw.product_title === "string" ? raw.product_title : "",
    reference_urls: Array.isArray(raw.reference_urls)
      ? raw.reference_urls.filter((item): item is string => typeof item === "string")
      : [],
    points_per_image: Number(raw.points_per_image) || 0,
    candidates_per_shot: Number(raw.candidates_per_shot) || KEYFRAME_CANDIDATES_PER_SHOT,
    style_palette: typeof raw.style_palette === "string" ? raw.style_palette : "",
    shots: Array.isArray(raw.shots)
      ? raw.shots
          .map(shotFromStored)
          .filter((item): item is KeyframeStoredShot => Boolean(item))
      : [],
  };
}

function promptFor(context: KeyframeContext, shot: ViralClonePlanShot, variant: number): string {
  return buildKeyframePrompt({
    shot,
    productTitle: context.productTitle,
    sellingPoints: shot.selling_points.length ? shot.selling_points : context.sellingPoints,
    palette: context.palette,
    variant,
  });
}

function storedShot(
  context: KeyframeContext,
  shot: ViralClonePlanShot,
  previous?: KeyframeStoredShot,
): KeyframeStoredShot {
  return {
    ...keyframeShotSnapshot(shot),
    prompt: promptFor(context, shot, 1),
    signature: keyframeShotSignature(keyframeShotSnapshot(shot)),
    status: previous?.status ?? "pending",
    selected_task_id: previous?.selected_task_id ?? null,
    keyframe_url: previous?.keyframe_url ?? "",
    candidates: previous?.candidates ?? [],
    error: previous?.error ?? "",
  };
}

async function loadContext(userId: number, taskId: number): Promise<KeyframeContext> {
  let planView;
  try {
    planView = await getViralClonePlan(userId, taskId);
  } catch (cause) {
    if (cause instanceof ClonePlanError) throw new KeyframeError(cause.message, cause.status);
    throw cause;
  }
  if (!planView.run_id) throw new KeyframeError("请先保存改写方案，再生成关键帧", 409);
  if (planView.plan.product_id === null) {
    throw new KeyframeError("请先在改写方案中绑定商品", 409);
  }
  const productId = planView.plan.product_id;
  const { product } = await getProduct(userId, productId);
  const referenceUrls = await productImageReferenceUrls(userId, productId);
  if (!referenceUrls.length) {
    throw new KeyframeError("商品还没有可用图片，请先上传主图", 409);
  }
  let palette = "";
  try {
    const insight = await getInsight(userId, planView.plan.insight_id);
    palette = insight.payload.style?.palette ?? "";
  } catch {
    palette = "";
  }
  const points = await loadBillingPoints();
  return {
    taskId,
    planRunId: planView.run_id,
    insightId: planView.plan.insight_id,
    plan: planView.plan,
    productId,
    productTitle: product.title,
    sellingPoints: product.selling_points,
    coverUrl: referenceUrls[0] ?? "",
    referenceUrls,
    pointsPerImage: Math.max(0, Math.round(points.get("image_generate") ?? 8)),
    palette,
  };
}

async function findKeyframeRun(
  userId: number,
  planRunId: number,
): Promise<typeof runs.$inferSelect | null> {
  const [row] = await db
    .select()
    .from(runs)
    .where(
      and(
        eq(runs.userId, userId),
        eq(runs.recipeKey, VIRAL_CLONE_KEYFRAME_RECIPE),
        sql`${runs.inputs}->>'plan_run_id' = ${String(planRunId)}`,
      ),
    )
    .orderBy(desc(runs.updateTime), desc(runs.id))
    .limit(1);
  return row ?? null;
}

function initialOutput(context: KeyframeContext): KeyframeOutput {
  return {
    task_id: context.taskId,
    plan_run_id: context.planRunId,
    insight_id: context.insightId,
    product_id: context.productId,
    product_title: context.productTitle,
    reference_urls: context.referenceUrls,
    points_per_image: context.pointsPerImage,
    candidates_per_shot: KEYFRAME_CANDIDATES_PER_SHOT,
    style_palette: context.palette,
    shots: context.plan.shots.map((shot) => storedShot(context, shot)),
  };
}

async function ensureKeyframeRun(
  userId: number,
  context: KeyframeContext,
): Promise<typeof runs.$inferSelect> {
  const existing = await findKeyframeRun(userId, context.planRunId);
  if (existing) return existing;
  await db
    .insert(runs)
    .values({
      userId,
      kind: "tool",
      recipeKey: VIRAL_CLONE_KEYFRAME_RECIPE,
      recipeVersion: VIRAL_CLONE_KEYFRAME_VERSION,
      productId: context.productId,
      status: "draft",
      idempotencyKey: `keyframes:${context.planRunId}`,
      inputs: {
        task_id: context.taskId,
        plan_run_id: context.planRunId,
        insight_id: context.insightId,
        product_id: context.productId,
        plan_snapshot: {
          keep: context.plan.keep,
          replace: context.plan.replace,
          selling_points: context.plan.selling_points,
          notes: context.plan.notes,
          shots: context.plan.shots.map(keyframeShotSnapshot),
        },
      },
      output: initialOutput(context),
      manifestSnapshot: {
        source: "viral_clone",
        plan_run_id: context.planRunId,
        product: {
          id: context.productId,
          title: context.productTitle,
          selling_points: context.sellingPoints,
        },
      },
      updateTime: new Date(),
    })
    .onConflictDoNothing();
  const created = await findKeyframeRun(userId, context.planRunId);
  if (!created) throw new KeyframeError("关键帧 Run 创建失败", 400);
  return created;
}

function mergeRunShots(
  context: KeyframeContext,
  output: KeyframeOutput,
): KeyframeStoredShot[] {
  const previous = new Map(output.shots.map((shot) => [shot.index, shot]));
  return context.plan.shots.map((shot) => storedShot(context, shot, previous.get(shot.index)));
}

function runStatus(shots: KeyframeStoredShot[]): string {
  if (shots.some((shot) => shot.status === "generating")) return "running";
  if (shots.some((shot) => shot.status === "succeeded")) return "succeeded";
  if (shots.length && shots.every((shot) => shot.status === "failed")) return "failed";
  return "draft";
}

async function saveRunOutput(
  userId: number,
  runId: number,
  output: KeyframeOutput,
  shots: KeyframeStoredShot[],
) {
  const [row] = await db
    .update(runs)
    .set({
      output: { ...output, shots },
      status: runStatus(shots),
      updateTime: new Date(),
    })
    .where(and(eq(runs.id, runId), eq(runs.userId, userId)))
    .returning();
  if (!row) throw new KeyframeError("关键帧 Run 不存在", 404);
  return row;
}

function assembleView(
  context: KeyframeContext,
  run: typeof runs.$inferSelect | null,
): ViralCloneKeyframeView {
  const output = run ? outputOf(run) : initialOutput(context);
  const saved = new Map(output.shots.map((shot) => [shot.index, shot]));
  const productChanged = Boolean(run) && output.product_id !== context.productId;
  const shots: KeyframeShot[] = context.plan.shots.map((planShot) => {
    const shot = saved.get(planShot.index);
    const snapshot = keyframeShotSnapshot(planShot);
    return {
      ...snapshot,
      prompt: promptFor(context, planShot, 1),
      status: shot?.status ?? "pending",
      selected_task_id: shot?.selected_task_id ?? null,
      keyframe_url: shot?.keyframe_url ?? "",
      candidates: shot?.candidates ?? [],
      error: shot?.error ?? "",
      stale: shot ? productChanged || shot.signature !== keyframeShotSignature(snapshot) : false,
    };
  });
  return {
    task_id: context.taskId,
    plan_run_id: context.planRunId,
    keyframe_run_id: run?.id ?? null,
    product: {
      id: context.productId,
      title: context.productTitle,
      selling_points: context.sellingPoints,
      cover_url: context.coverUrl,
    },
    reference_urls: context.referenceUrls,
    points_per_image: context.pointsPerImage,
    candidates_per_shot: KEYFRAME_CANDIDATES_PER_SHOT,
    shots,
    ready_count: shots.filter((shot) => shot.status === "succeeded").length,
    generating_count: shots.filter((shot) => shot.status === "generating").length,
    failed_count: shots.filter((shot) => shot.status === "failed").length,
    updated_at: run?.updateTime ? run.updateTime.toISOString() : null,
  };
}

export async function getViralCloneKeyframes(
  userId: number,
  taskId: number,
): Promise<ViralCloneKeyframeView> {
  const context = await loadContext(userId, taskId);
  const run = await findKeyframeRun(userId, context.planRunId);
  return assembleView(context, run);
}

async function submitCandidates(
  userId: number,
  context: KeyframeContext,
  runId: number,
  shot: ViralClonePlanShot,
  force: boolean,
): Promise<{ output: KeyframeOutput; shots: KeyframeStoredShot[]; submitted: number }> {
  const run = await findKeyframeRun(userId, context.planRunId);
  if (!run || run.id !== runId) throw new KeyframeError("关键帧 Run 不存在", 404);
  const output = outputOf(run);
  const shots = mergeRunShots(context, output);
  const target = shots.find((item) => item.index === shot.index);
  if (!target) throw new KeyframeError("镜头不在当前改写方案中", 404);
  if (target.status === "generating" && !force) {
    throw new KeyframeError("该镜头正在生成，请稍候", 409);
  }

  const candidates: KeyframeCandidate[] = [];
  const errors: string[] = [];
  let submitted = 0;
  for (let variant = 1; variant <= KEYFRAME_CANDIDATES_PER_SHOT; variant += 1) {
    try {
      const task = await createGeneration(userId, {
        type: "image",
        prompt: promptFor(context, shot, variant),
        negativePrompt: KEYFRAME_NEGATIVE_PROMPT,
        referenceUrls: context.referenceUrls.slice(0, 3),
        options: {
          product_id: context.productId,
          recipe_key: VIRAL_CLONE_KEYFRAME_SHOT_RECIPE,
          keyframe_run_id: runId,
          plan_run_id: context.planRunId,
          shot_index: shot.index,
          variant,
          aspect_ratio: "9:16",
          resolution: "2k",
          count: "1",
        },
        billing:
          context.pointsPerImage > 0
            ? {
                points: context.pointsPerImage,
                scene: "image_generate",
                remark: `关键帧 · 镜头 ${shot.index} 候选 ${variant}`,
              }
            : undefined,
      });
      const state = typeof task.state === "string" ? task.state : "running";
      const url = Array.isArray(task.assets) ? task.assets[0]?.url ?? "" : "";
      candidates.push({
        task_id: task.id,
        url,
        state,
        at: Math.floor(Date.now() / 1000),
        variant,
      });
      submitted += 1;
    } catch (cause) {
      errors.push(cause instanceof Error ? cause.message.slice(0, 200) : `候选 ${variant} 提交失败`);
    }
  }

  target.candidates = candidates;
  target.status = candidates.length ? "generating" : "failed";
  target.error = errors.join("；");
  target.prompt = promptFor(context, shot, 1);
  target.signature = keyframeShotSignature(keyframeShotSnapshot(shot));
  if (!candidates.length) target.keyframe_url = "";

  const row = await saveRunOutput(userId, runId, output, shots);
  return { output: outputOf(row), shots, submitted };
}

export async function generateViralCloneKeyframes(
  userId: number,
  taskId: number,
  input: { shot_index?: unknown; missing?: unknown; force?: unknown } = {},
): Promise<{
  view: ViralCloneKeyframeView;
  generated_shots: number;
  submitted_tasks: number;
  points: number;
}> {
  const context = await loadContext(userId, taskId);
  const run = await ensureKeyframeRun(userId, context);
  const current = outputOf(run);
  const shots = mergeRunShots(context, current);
  const shotIndex = Number(input.shot_index);
  const hasShotIndex = Number.isSafeInteger(shotIndex) && shotIndex > 0;
  const force = input.force === true;
  let targets: ViralClonePlanShot[];
  if (hasShotIndex) {
    const target = context.plan.shots.find((shot) => shot.index === shotIndex);
    if (!target) throw new KeyframeError("镜头不在当前改写方案中", 404);
    targets = [target];
  } else if (input.missing === true) {
    targets = context.plan.shots.filter((shot) => {
      const stored = shots.find((item) => item.index === shot.index);
      return !stored?.candidates.length && stored?.status !== "generating";
    });
  } else {
    throw new KeyframeError("请选择要生成的镜头", 400);
  }
  if (!targets.length) {
    return {
      view: assembleView(context, await findKeyframeRun(userId, context.planRunId)),
      generated_shots: 0,
      submitted_tasks: 0,
      points: 0,
    };
  }

  let generated = 0;
  let submitted = 0;
  for (const shot of targets) {
    const result = await submitCandidates(userId, context, run.id, shot, force);
    generated += 1;
    submitted += result.submitted;
  }
  const latest = await findKeyframeRun(userId, context.planRunId);
  return {
    view: assembleView(context, latest),
    generated_shots: generated,
    submitted_tasks: submitted,
    points: submitted * context.pointsPerImage,
  };
}

export async function selectViralCloneKeyframe(
  userId: number,
  taskId: number,
  input: { shot_index?: unknown; task_id?: unknown },
): Promise<ViralCloneKeyframeView> {
  const shotIndex = Number(input.shot_index);
  const candidateTaskId = Number(input.task_id);
  if (!Number.isSafeInteger(shotIndex) || shotIndex <= 0) {
    throw new KeyframeError("镜头序号不合法", 400);
  }
  if (!Number.isSafeInteger(candidateTaskId) || candidateTaskId <= 0) {
    throw new KeyframeError("候选任务不合法", 400);
  }
  const context = await loadContext(userId, taskId);
  const run = await findKeyframeRun(userId, context.planRunId);
  if (!run) throw new KeyframeError("该镜头还没有生成关键帧", 404);
  const output = outputOf(run);
  const shots = mergeRunShots(context, output);
  const target = shots.find((shot) => shot.index === shotIndex);
  if (!target) throw new KeyframeError("镜头不在当前改写方案中", 404);
  const candidate = target.candidates.find((item) => item.task_id === candidateTaskId);
  if (!candidate) throw new KeyframeError("候选关键帧不存在", 404);

  let url = candidate.url;
  let state = candidate.state;
  if (!url || state !== "succeeded") {
    const task = await getGenerationStatus(userId, "image", String(candidate.task_id));
    state = task.state;
    url = Array.isArray(task.assets) ? task.assets[0]?.url ?? "" : "";
  }
  if (!url) throw new KeyframeError("候选关键帧还没生成完成", 409);

  candidate.url = url;
  candidate.state = state;
  target.selected_task_id = candidate.task_id;
  target.keyframe_url = url;
  target.status = "succeeded";
  target.error = "";
  await saveRunOutput(userId, run.id, output, shots);
  return assembleView(context, await findKeyframeRun(userId, context.planRunId));
}

export async function refreshViralCloneKeyframes(
  userId: number,
  taskId: number,
): Promise<ViralCloneKeyframeView> {
  const context = await loadContext(userId, taskId);
  const run = await findKeyframeRun(userId, context.planRunId);
  if (!run) return assembleView(context, null);
  const output = outputOf(run);
  const shots = mergeRunShots(context, output);
  let changed = false;

  for (const shot of shots) {
    const previousStatus = shot.status;
    const previousKeyframe = shot.keyframe_url;
    let sawGenerating = false;
    for (const candidate of shot.candidates) {
      if (TERMINAL_STATES.has(candidate.state)) continue;
      try {
        const task = await getGenerationStatus(userId, "image", String(candidate.task_id));
        const url = Array.isArray(task.assets) ? task.assets[0]?.url ?? "" : "";
        if (candidate.state !== task.state || (url && candidate.url !== url)) changed = true;
        candidate.state = task.state;
        if (url) candidate.url = url;
      } catch (cause) {
        sawGenerating = true;
        shot.error = cause instanceof Error ? cause.message.slice(0, 200) : "查询生成状态失败";
        continue;
      }
      if (!TERMINAL_STATES.has(candidate.state)) sawGenerating = true;
    }

    const selected = shot.candidates.find((item) => item.task_id === shot.selected_task_id);
    if (selected?.url && selected.state === "succeeded") {
      shot.keyframe_url = selected.url;
    }
    const succeeded = shot.candidates.find((item) => item.state === "succeeded" && item.url);
    const failed = shot.candidates.length > 0 && shot.candidates.every((item) => TERMINAL_STATES.has(item.state) && item.state !== "succeeded");
    if (sawGenerating || shot.candidates.some((item) => !TERMINAL_STATES.has(item.state))) {
      shot.status = "generating";
    } else if (succeeded) {
      shot.status = "succeeded";
      if (!shot.keyframe_url) shot.keyframe_url = succeeded.url;
    } else if (failed) {
      shot.status = "failed";
      if (!shot.error) shot.error = "候选关键帧生成失败，可重试或更换参考图";
    }
    if (shot.status !== previousStatus || shot.keyframe_url !== previousKeyframe) changed = true;
  }

  if (changed) await saveRunOutput(userId, run.id, output, shots);
  return assembleView(context, await findKeyframeRun(userId, context.planRunId));
}
