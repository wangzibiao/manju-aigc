import { and, desc, eq } from "drizzle-orm";

import {
  DEFAULT_IMAGE_ASPECT_RATIO,
  parseAspectRatio,
} from "@/lib/aspect-ratios";
import {
  PERSON_SWAP_MAX_CANDIDATES,
  PERSON_SWAP_POSES,
  PERSON_SWAP_RECIPE,
  PERSON_SWAP_STEP_LABELS,
  type PersonSwapBox,
  type PersonSwapCandidate,
  type PersonSwapMode,
  type PersonSwapPlanInput,
  type PersonSwapPose,
  type PersonSwapRegion,
  type PersonSwapRun,
  type PersonSwapStep,
  type PersonSwapStepKey,
  type PersonSwapStepStatus,
} from "@/lib/product-person-swap";
import { optionalScene } from "@/server/ai";
import { resolveGenerationBilling } from "@/server/billing-points";
import { createGeneration, getGenerationStatus } from "@/server/creations";
import { db } from "@/server/db";
import { runs } from "@/server/db/schema";
import { getProduct } from "@/server/products";
import { buildContactSheet, buildRegionMask } from "@/server/production/swap-media";
import { getComposeManifest } from "@/server/registry/manifests";
import { absoluteMediaUrls } from "@/server/storage";
import { loadBillingPoints } from "@/server/workflow-billing";

const CANDIDATE_LIMIT = 6;
const STORE_FOLDER = "product-swap";

const POSE_PROMPTS: Record<PersonSwapPose, string> = {
  keep: "保持参考图人物姿势与镜头机位不变。",
  standing: "人物自然站姿，重心均匀，肩线放松，全身入镜。",
  fashion: "时尚全身站姿，肩线打开，轮廓舒展，商业大片的姿态。",
  walking: "行走中的自然抓拍姿态，衣摆有轻微动态。",
  sitting: "优雅坐姿，身体侧向镜头约 45 度。",
  side: "侧身 45 度站姿，展现服装侧面廓形。",
};

const ANALYSIS_SCHEMA = [
  "只输出 JSON，不要 Markdown。坐标以 0-1000 归一化，x/y 为左上角：",
  '{"person":{"x":0,"y":0,"w":0,"h":0},"garment":{"x":0,"y":0,"w":0,"h":0},"note":"一句话说明保留区域与风险","garment_summary":"服饰/物品的款式颜色材质","scene_summary":"人物与场景/姿势描述"}',
].join("\n");

function httpError(message: string, status: 400 | 404 | 409 = 400): Error {
  return Object.assign(new Error(message), { status });
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function textOf(value: unknown, limit: number): string {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

function seconds(value: Date | null): number {
  return value ? Math.floor(value.getTime() / 1000) : 0;
}

function modeOf(value: unknown): PersonSwapMode {
  return value === "person" ? "person" : "dress";
}

function poseOf(value: unknown): PersonSwapPose {
  return PERSON_SWAP_POSES.some((item) => item.value === value) ? (value as PersonSwapPose) : "keep";
}

function boxOf(value: unknown): PersonSwapBox | null {
  const raw = recordOf(value);
  const x = Number(raw.x);
  const y = Number(raw.y);
  const w = Number(raw.w);
  const h = Number(raw.h);
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return null;
  const clamp = (num: number) => Math.max(0, Math.min(1000, Math.round(num)));
  const left = clamp(x);
  const top = clamp(y);
  return {
    x: left,
    y: top,
    w: Math.min(clamp(w), 1000 - left),
    h: Math.min(clamp(h), 1000 - top),
  };
}

function stepsOf(value: unknown): PersonSwapStep[] {
  const raw = Array.isArray(value) ? value : [];
  const stored = new Map(
    raw.map((item) => {
      const record = recordOf(item);
      return [String(record.key ?? ""), record] as const;
    }),
  );
  return (Object.keys(PERSON_SWAP_STEP_LABELS) as PersonSwapStepKey[]).map((key) => {
    const record = stored.get(key) ?? {};
    const status = typeof record.status === "string" ? record.status : "pending";
    return {
      key,
      status: status as PersonSwapStepStatus,
      note: typeof record.note === "string" ? record.note : "",
    };
  });
}

function candidatesOf(value: unknown): PersonSwapCandidate[] {
  return (Array.isArray(value) ? value : [])
    .map((item) => recordOf(item))
    .filter((item) => Number(item.task_id) > 0)
    .map((item) => ({
      task_id: Number(item.task_id),
      url: typeof item.url === "string" ? item.url : "",
      state: typeof item.state === "string" ? item.state : "running",
      pose: poseOf(item.pose),
      at: Number(item.at) || 0,
    }))
    .slice(0, CANDIDATE_LIMIT);
}

function toRun(row: typeof runs.$inferSelect): PersonSwapRun {
  const output = recordOf(row.output);
  const region = recordOf(output.region);
  return {
    run_id: row.id,
    product_id: Number(row.productId),
    mode: modeOf(output.mode),
    pose: poseOf(output.pose),
    item_url: typeof output.item_url === "string" ? output.item_url : "",
    base_url: typeof output.base_url === "string" ? output.base_url : "",
    aspect_ratio: typeof output.aspect_ratio === "string" ? output.aspect_ratio : "3:4",
    prompt: typeof output.prompt === "string" ? output.prompt : "",
    note: typeof output.note === "string" ? output.note : "",
    points_per_image: Number(output.points_per_image) || 0,
    region: output.region
      ? {
          person: boxOf(region.person),
          garment: boxOf(region.garment),
          note: typeof region.note === "string" ? region.note : "",
          source: region.source === "vision" ? "vision" : "skipped",
        }
      : null,
    mask_url: typeof output.mask_url === "string" ? output.mask_url : "",
    sheet_url: typeof output.sheet_url === "string" ? output.sheet_url : "",
    steps: stepsOf(output.steps),
    candidates: candidatesOf(output.candidates),
    selected_task_id: Number(output.selected_task_id) || null,
    create_time: seconds(row.createTime),
  };
}

async function findRow(
  userId: number,
  productId: number,
  runId?: number | null,
): Promise<typeof runs.$inferSelect | null> {
  const where = runId
    ? and(
        eq(runs.id, runId),
        eq(runs.userId, userId),
        eq(runs.productId, productId),
        eq(runs.recipeKey, PERSON_SWAP_RECIPE),
      )
    : and(
        eq(runs.userId, userId),
        eq(runs.productId, productId),
        eq(runs.recipeKey, PERSON_SWAP_RECIPE),
      );
  const [row] = await db.select().from(runs).where(where).orderBy(desc(runs.id)).limit(1);
  return row ?? null;
}

export async function getPersonSwapRun(
  userId: number,
  productId: number,
  runId?: number | null,
): Promise<PersonSwapRun | null> {
  const row = await findRow(userId, productId, runId);
  return row ? toRun(row) : null;
}

async function mutateRun(
  userId: number,
  productId: number,
  runId: number,
  mutate: (run: PersonSwapRun) => void,
): Promise<PersonSwapRun> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(runs)
      .where(
        and(
          eq(runs.id, runId),
          eq(runs.userId, userId),
          eq(runs.productId, productId),
          eq(runs.recipeKey, PERSON_SWAP_RECIPE),
        ),
      )
      .limit(1)
      .for("update");
    if (!row) throw httpError("换装方案不存在", 404);
    const run = toRun(row);
    mutate(run);
    await tx
      .update(runs)
      .set({ output: run as unknown as Record<string, unknown>, updateTime: new Date() })
      .where(eq(runs.id, runId));
    return run;
  });
}

function setStep(
  run: PersonSwapRun,
  key: PersonSwapStepKey,
  status: PersonSwapStepStatus,
  note: string,
): void {
  const step = run.steps.find((item) => item.key === key);
  if (step) {
    step.status = status;
    step.note = note;
  }
}

function stepNote(run: PersonSwapRun, key: PersonSwapStepKey): string {
  return run.steps.find((item) => item.key === key)?.note ?? "";
}

function buildPrompt(input: {
  mode: PersonSwapMode;
  pose: PersonSwapPose;
  note: string;
  itemSummary: string;
  sceneSummary: string;
  regionNote: string;
}): string {
  const base =
    getComposeManifest(input.mode === "dress" ? "image_swap" : "item_replace")?.prompt ??
    "保持主体身份与场景不变，只替换目标人物的服饰或人物本身。";
  const parts = [base, POSE_PROMPTS[input.pose]];
  if (input.itemSummary) parts.push(`商品图识别：${input.itemSummary}。`);
  if (input.sceneSummary) parts.push(`底图识识：${input.sceneSummary}。`);
  if (input.regionNote) parts.push(`需要保护的区域：${input.regionNote}。`);
  if (input.note) parts.push(`补充要求：${input.note}`);
  return parts.join("\n").slice(0, 3_000);
}

async function analyzePair(
  userId: number,
  itemUrl: string,
  baseUrl: string,
): Promise<{ region: PersonSwapRegion; itemSummary: string; sceneSummary: string } | null> {
  try {
    const absolute = await absoluteMediaUrls([itemUrl, baseUrl]);
    const content: Record<string, unknown>[] = [
      {
        type: "text",
        text: [
          "第一张是商品图，第二张是需要换装/人物替换的底图。",
          "找出底图中的人物与需要替换的服饰区域，同时概括商品与场景。",
          ANALYSIS_SCHEMA,
        ].join("\n"),
      },
    ];
    for (const url of absolute) content.push({ type: "image_url", image_url: { url } });
    const result = await optionalScene(
      "vision_analyze",
      async (config, report) => {
        const { chatCompletion, parseJsonLoose } = await import("@/server/ai");
        const raw = await chatCompletion(
          config,
          [
            { role: "system", content: "你是电商换装助手，只输出 JSON。" },
            { role: "user", content },
          ],
          { json: true, temperature: 0.1, onUsage: report },
        );
        return recordOf(parseJsonLoose(raw));
      },
      { userId, capability: "vision.analyze" },
    );
    if (!result) return null;
    const note = textOf(result.note, 200);
    return {
      region: {
        person: boxOf(result.person),
        garment: boxOf(result.garment),
        note,
        source: "vision",
      },
      itemSummary: textOf(result.garment_summary, 300),
      sceneSummary: textOf(result.scene_summary, 300),
    };
  } catch {
    return null;
  }
}

async function buildMaskPreview(
  runId: number,
  baseUrl: string,
  region: PersonSwapRegion,
): Promise<string> {
  const boxes = [
    { box: region.person, color: "#12b8a6", label: "人物" },
    { box: region.garment, color: "#e0559b", label: "服饰" },
  ].filter((item): item is { box: PersonSwapBox; color: string; label: string } => Boolean(item.box));
  return buildRegionMask({
    baseUrl,
    boxes,
    folder: STORE_FOLDER,
    name: `person-swap-${runId}-mask.png`,
  });
}

export async function planPersonSwap(
  userId: number,
  productId: number,
  input: PersonSwapPlanInput,
): Promise<{ run: PersonSwapRun; points: number }> {
  const { product, assets } = await getProduct(userId, productId);
  const images = assets.filter((asset) => asset.role !== "video" && asset.url);
  const itemUrl = textOf(input.item_url, 500) || images[0]?.url || "";
  const baseUrl =
    textOf(input.base_url, 500) || images[1]?.url || images[0]?.url || "";
  if (!itemUrl) throw httpError("商品还没有可用图片，请先上传商品图");
  if (!baseUrl) throw httpError("请先选择或上传底图（人物/场景图）");

  const mode = modeOf(input.mode);
  const pose = poseOf(input.pose);
  const note = textOf(input.note, 500);
  const aspectRatio = parseAspectRatio(input.aspect_ratio) ?? DEFAULT_IMAGE_ASPECT_RATIO;

  const analyzed = await analyzePair(userId, itemUrl, baseUrl);
  const region = analyzed?.region ?? null;
  const prompt = buildPrompt({
    mode,
    pose,
    note,
    itemSummary: analyzed?.itemSummary ?? "",
    sceneSummary: analyzed?.sceneSummary ?? "",
    regionNote: region?.note ?? "",
  });

  const points = Math.max(0, Math.round((await loadBillingPoints()).get("image_generate") ?? 8));
  const steps: PersonSwapStep[] = [
    {
      key: "segment",
      status: region ? "succeeded" : "skipped",
      note: region ? "已识别人物与服饰区域" : "视觉模型未配置或未返回区域，直接按提示词重绘",
    },
    { key: "mask", status: "pending", note: "" },
    { key: "repaint", status: "pending", note: "" },
    { key: "fuse", status: "pending", note: "" },
    { key: "candidates", status: "pending", note: "" },
  ];

  const [row] = await db
    .insert(runs)
    .values({
      userId,
      kind: "tool",
      recipeKey: PERSON_SWAP_RECIPE,
      productId,
      status: "succeeded",
      inputs: { mode, pose, item_url: itemUrl, base_url: baseUrl },
      output: {
        mode,
        pose,
        item_url: itemUrl,
        base_url: baseUrl,
        aspect_ratio: aspectRatio,
        prompt,
        note,
        points_per_image: points,
        region,
        mask_url: "",
        sheet_url: "",
        steps,
        candidates: [],
        selected_task_id: null,
      } satisfies Partial<PersonSwapRun>,
    })
    .returning();
  if (!row) throw httpError("换装方案写入失败");
  const run = toRun(row);
  run.product_id = Number(row.productId);
  const productName = product.title || "商品";

  if (!region) {
    return { run: await mutateRun(userId, productId, row.id, (current) => {
      setStep(current, "mask", "skipped", "缺少可用蒙版区域");
    }), points };
  }

  try {
    const maskUrl = await buildMaskPreview(row.id, baseUrl, region);
    return {
      run: await mutateRun(userId, productId, row.id, (current) => {
        current.mask_url = maskUrl;
        setStep(current, "mask", "succeeded", `粗区域蒙版已生成 · ${productName}`);
      }),
      points,
    };
  } catch {
    return {
      run: await mutateRun(userId, productId, row.id, (current) => {
        setStep(current, "mask", "skipped", "底图无法读取，跳过蒙版预览");
      }),
      points,
    };
  }
}

function stateToCandidateState(state: string): string {
  if (state === "succeeded") return "succeeded";
  if (state === "failed" || state === "canceled") return "failed";
  return "running";
}

export async function generatePersonSwapCandidates(
  userId: number,
  productId: number,
  input: { run_id: number; count?: number; force?: boolean },
): Promise<PersonSwapRun> {
  const run = await getPersonSwapRun(userId, productId, input.run_id);
  if (!run) throw httpError("换装方案不存在", 404);
  const active = run.candidates.some((item) => item.state === "running");
  if (active && !input.force) throw httpError("候选正在生成，请稍候", 409);

  const count = Math.max(
    1,
    Math.min(PERSON_SWAP_MAX_CANDIDATES, Math.trunc(Number(input.count) || 2)),
  );
  const poses = PERSON_SWAP_POSES.map((item) => item.value);
  const start = Math.max(0, poses.indexOf(run.pose));
  const referenceUrls = await absoluteMediaUrls([run.item_url, run.base_url]);
  const created: { task_id: number; pose: PersonSwapPose; url: string }[] = [];
  for (let index = 0; index < count; index += 1) {
    const pose = poses[(start + index) % poses.length]!;
    const billing = await resolveGenerationBilling({
      type: "image",
      scene: "image_generate",
      resolution: "2k",
      count: 1,
      remark: `换装候选 · ${pose}`,
    });
    const task = await createGeneration(userId, {
      type: "image",
      prompt: `${run.prompt}\n${POSE_PROMPTS[pose]}`,
      referenceUrls: referenceUrls.filter(Boolean),
      options: {
        product_id: productId,
        recipe_key: PERSON_SWAP_RECIPE,
        person_swap_run_id: run.run_id,
        aspect_ratio: run.aspect_ratio,
        resolution: "2k",
        count: "1",
      },
      billing: billing
        ? {
            points: billing.points,
            scene: billing.scene,
            remark: billing.remark,
            dynamicRules: billing.dynamicRules,
            pricing: billing.pricing,
            usage: billing.usage,
          }
        : undefined,
    });
    const url = Array.isArray(task.assets) ? task.assets[0]?.url ?? "" : "";
    created.push({ task_id: task.id, pose, url });
  }

  return mutateRun(userId, productId, run.run_id, (current) => {
    const at = Math.floor(Date.now() / 1000);
    for (const item of created) {
      current.candidates.unshift({
        task_id: item.task_id,
        url: item.url,
        state: "running",
        pose: item.pose,
        at,
      });
    }
    current.candidates = current.candidates.slice(0, CANDIDATE_LIMIT);
    setStep(current, "repaint", "running", `已提交 ${created.length} 个换装任务`);
    setStep(current, "candidates", "pending", "");
  });
}

async function settleCandidates(userId: number, run: PersonSwapRun): Promise<boolean> {
  let changed = false;
  for (const candidate of run.candidates) {
    if (candidate.state !== "running") continue;
    try {
      const task = await getGenerationStatus(userId, "image", String(candidate.task_id));
      const url = Array.isArray(task.assets) ? task.assets[0]?.url ?? "" : "";
      const next = stateToCandidateState(task.state);
      if (next !== candidate.state || (url && url !== candidate.url)) {
        candidate.state = next;
        if (url) candidate.url = url;
        changed = true;
      }
    } catch {
      // 查询失败保持现状，等待下一次刷新
    }
  }
  return changed;
}

async function composeSheet(run: PersonSwapRun): Promise<string> {
  const ready = run.candidates.filter((item) => item.state === "succeeded" && item.url);
  if (!ready.length) throw httpError("还没有可拼版的候选图");
  return buildContactSheet({
    urls: ready.map((item) => item.url),
    folder: STORE_FOLDER,
    name: `person-swap-${run.run_id}-sheet.jpg`,
  });
}

export async function refreshPersonSwap(
  userId: number,
  productId: number,
  runId: number,
): Promise<PersonSwapRun> {
  const run = await getPersonSwapRun(userId, productId, runId);
  if (!run) throw httpError("换装方案不存在", 404);
  const settled = await settleCandidates(userId, run);
  const generating = run.candidates.some((item) => item.state === "running");
  if (!settled && !generating) return run;

  const succeeded = run.candidates.filter((item) => item.state === "succeeded").length;
  const failed = run.candidates.filter((item) => item.state === "failed").length;
  let sheetUrl = run.sheet_url;
  let fuseStatus: PersonSwapStepStatus = generating ? "running" : "pending";
  let fuseNote = generating ? "等待候选生成完成后拼版" : "";
  if (!generating && succeeded > 0) {
    try {
      sheetUrl = await composeSheet(run);
      fuseStatus = "succeeded";
      fuseNote = `${succeeded} 个候选已拼版，可直接对比挑选`;
    } catch {
      fuseStatus = "failed";
      fuseNote = "候选拼版失败，可单张查看";
    }
  } else if (!generating) {
    fuseStatus = "failed";
    fuseNote = "候选全部生成失败，请重试";
  }

  return mutateRun(userId, productId, runId, (current) => {
    current.candidates = run.candidates;
    current.sheet_url = sheetUrl;
    setStep(current, "repaint", generating ? "running" : failed ? "failed" : "succeeded", generating ? "候选生成中" : failed ? `${failed} 个任务失败` : "换装重绘完成");
    setStep(current, "fuse", fuseStatus, fuseNote);
    setStep(
      current,
      "candidates",
      succeeded > 0 ? "succeeded" : generating ? "running" : "failed",
      succeeded > 0 ? `共 ${succeeded} 个候选可挑选` : stepNote(current, "candidates") || "等待候选",
    );
  });
}

export async function selectPersonSwapCandidate(
  userId: number,
  productId: number,
  input: { run_id: number; task_id: number },
): Promise<PersonSwapRun> {
  const run = await getPersonSwapRun(userId, productId, input.run_id);
  if (!run) throw httpError("换装方案不存在", 404);
  const candidate = run.candidates.find((item) => item.task_id === input.task_id);
  if (!candidate) throw httpError("候选图不存在", 404);
  return mutateRun(userId, productId, run.run_id, (current) => {
    current.selected_task_id = candidate.task_id;
  });
}
