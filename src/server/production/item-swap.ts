import { and, desc, eq } from "drizzle-orm";

import {
  DEFAULT_IMAGE_ASPECT_RATIO,
  parseAspectRatio,
} from "@/lib/aspect-ratios";
import {
  ITEM_SWAP_MAX_CANDIDATES,
  ITEM_SWAP_RECIPE,
  ITEM_SWAP_STEP_LABELS,
  type ItemSwapBox,
  type ItemSwapCandidate,
  type ItemSwapMode,
  type ItemSwapPlanInput,
  type ItemSwapRegion,
  type ItemSwapRun,
  type ItemSwapStep,
  type ItemSwapStepKey,
  type ItemSwapStepStatus,
} from "@/lib/product-item-swap";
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

const SCENE_BASE_PROMPT =
  "把商品原图中的商品放入参考场景中。保持商品外观、logo、颜色、材质和比例不变；匹配场景透视、光源方向、色温与阴影，落地自然，不改变商品本身，商业摄影质感。";

const ANALYSIS_SCHEMA = [
  "只输出 JSON，不要 Markdown。坐标以 0-1000 归一化，x/y 为左上角：",
  '{"item":{"x":0,"y":0,"w":0,"h":0},"scene":{"x":0,"y":0,"w":0,"h":0},"note":"一句话说明替换区域与光影风险","item_summary":"参考商品的款式颜色材质","scene_summary":"底图场景、台面与光源方向"}',
  "第二张图里没有可对应商品时 item 返回 null。",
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

function modeOf(value: unknown): ItemSwapMode {
  return value === "scene" ? "scene" : "item";
}

function boxOf(value: unknown): ItemSwapBox | null {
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

function stepsOf(value: unknown): ItemSwapStep[] {
  const raw = Array.isArray(value) ? value : [];
  const stored = new Map(
    raw.map((item) => {
      const record = recordOf(item);
      return [String(record.key ?? ""), record] as const;
    }),
  );
  return (Object.keys(ITEM_SWAP_STEP_LABELS) as ItemSwapStepKey[]).map((key) => {
    const record = stored.get(key) ?? {};
    const status = typeof record.status === "string" ? record.status : "pending";
    return {
      key,
      status: status as ItemSwapStepStatus,
      note: typeof record.note === "string" ? record.note : "",
    };
  });
}

function candidatesOf(value: unknown): ItemSwapCandidate[] {
  return (Array.isArray(value) ? value : [])
    .map((item) => recordOf(item))
    .filter((item) => Number(item.task_id) > 0)
    .map((item) => ({
      task_id: Number(item.task_id),
      url: typeof item.url === "string" ? item.url : "",
      state: typeof item.state === "string" ? item.state : "running",
      at: Number(item.at) || 0,
    }))
    .slice(0, CANDIDATE_LIMIT);
}

function toRun(row: typeof runs.$inferSelect): ItemSwapRun {
  const output = recordOf(row.output);
  const region = recordOf(output.region);
  return {
    run_id: row.id,
    product_id: Number(row.productId),
    mode: modeOf(output.mode),
    item_url: typeof output.item_url === "string" ? output.item_url : "",
    scene_url: typeof output.scene_url === "string" ? output.scene_url : "",
    aspect_ratio: typeof output.aspect_ratio === "string" ? output.aspect_ratio : "3:4",
    prompt: typeof output.prompt === "string" ? output.prompt : "",
    note: typeof output.note === "string" ? output.note : "",
    points_per_image: Number(output.points_per_image) || 0,
    region: output.region
      ? {
          item: boxOf(region.item),
          scene: boxOf(region.scene),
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
        eq(runs.recipeKey, ITEM_SWAP_RECIPE),
      )
    : and(
        eq(runs.userId, userId),
        eq(runs.productId, productId),
        eq(runs.recipeKey, ITEM_SWAP_RECIPE),
      );
  const [row] = await db.select().from(runs).where(where).orderBy(desc(runs.id)).limit(1);
  return row ?? null;
}

export async function getItemSwapRun(
  userId: number,
  productId: number,
  runId?: number | null,
): Promise<ItemSwapRun | null> {
  const row = await findRow(userId, productId, runId);
  return row ? toRun(row) : null;
}

async function mutateRun(
  userId: number,
  productId: number,
  runId: number,
  mutate: (run: ItemSwapRun) => void,
): Promise<ItemSwapRun> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(runs)
      .where(
        and(
          eq(runs.id, runId),
          eq(runs.userId, userId),
          eq(runs.productId, productId),
          eq(runs.recipeKey, ITEM_SWAP_RECIPE),
        ),
      )
      .limit(1)
      .for("update");
    if (!row) throw httpError("替换方案不存在", 404);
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
  run: ItemSwapRun,
  key: ItemSwapStepKey,
  status: ItemSwapStepStatus,
  note: string,
): void {
  const step = run.steps.find((item) => item.key === key);
  if (step) {
    step.status = status;
    step.note = note;
  }
}

function stepNote(run: ItemSwapRun, key: ItemSwapStepKey): string {
  return run.steps.find((item) => item.key === key)?.note ?? "";
}

function modeLabel(mode: ItemSwapMode): string {
  return mode === "item" ? "商品替换" : "场景替换";
}

function buildPrompt(input: {
  mode: ItemSwapMode;
  note: string;
  itemSummary: string;
  sceneSummary: string;
  regionNote: string;
}): string {
  const base =
    input.mode === "item"
      ? (getComposeManifest("item_replace")?.prompt ??
        "只替换同类物品，其他人物、场景、构图、光线与镜头保持不变。")
      : SCENE_BASE_PROMPT;
  const parts = [base];
  if (input.itemSummary) parts.push(`参考商品识别：${input.itemSummary}。`);
  if (input.sceneSummary) parts.push(`底图识别：${input.sceneSummary}。`);
  if (input.regionNote) parts.push(`替换区域与风险：${input.regionNote}。`);
  if (input.note) parts.push(`补充要求：${input.note}`);
  return parts.join("\n").slice(0, 3_000);
}

async function analyzePair(
  userId: number,
  itemUrl: string,
  sceneUrl: string,
): Promise<{ region: ItemSwapRegion; itemSummary: string; sceneSummary: string } | null> {
  try {
    const absolute = await absoluteMediaUrls([itemUrl, sceneUrl]);
    const content: Record<string, unknown>[] = [
      {
        type: "text",
        text: [
          "第一张是参考商品图，第二张是要替换商品或场景的底图。",
          "识别底图中需要被替换的商品区域与场景区域，并概括参考商品与底图场景。",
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
            { role: "system", content: "你是电商商品替换助手，只输出 JSON。" },
            { role: "user", content },
          ],
          { json: true, temperature: 0.1, onUsage: report },
        );
        return recordOf(parseJsonLoose(raw));
      },
      { userId, capability: "vision.analyze" },
    );
    if (!result) return null;
    return {
      region: {
        item: boxOf(result.item),
        scene: boxOf(result.scene),
        note: textOf(result.note, 200),
        source: "vision",
      },
      itemSummary: textOf(result.item_summary, 300),
      sceneSummary: textOf(result.scene_summary, 300),
    };
  } catch {
    return null;
  }
}

async function buildMaskPreview(
  runId: number,
  sceneUrl: string,
  region: ItemSwapRegion,
): Promise<string> {
  const boxes = [
    { box: region.item, color: "#e0559b", label: "商品" },
    { box: region.scene, color: "#12b8a6", label: "场景" },
  ].filter((item): item is { box: ItemSwapBox; color: string; label: string } => Boolean(item.box));
  return buildRegionMask({
    baseUrl: sceneUrl,
    boxes,
    folder: STORE_FOLDER,
    name: `item-swap-${runId}-mask.png`,
  });
}

export async function planItemSwap(
  userId: number,
  productId: number,
  input: ItemSwapPlanInput,
): Promise<{ run: ItemSwapRun; points: number }> {
  const { product, assets } = await getProduct(userId, productId);
  const images = assets.filter((asset) => asset.role !== "video" && asset.url);
  const itemUrl = textOf(input.item_url, 500) || images[0]?.url || "";
  const sceneUrl = textOf(input.scene_url, 500) || images[1]?.url || images[0]?.url || "";
  if (!itemUrl) throw httpError("商品还没有可用图片，请先上传商品图");
  if (!sceneUrl) throw httpError("请先选择或上传场景 / 底图");
  if (itemUrl === sceneUrl) throw httpError("请选择两张不同的图片作为商品图与场景图");

  const mode = modeOf(input.mode);
  const note = textOf(input.note, 500);
  const aspectRatio = parseAspectRatio(input.aspect_ratio) ?? DEFAULT_IMAGE_ASPECT_RATIO;

  const analyzed = await analyzePair(userId, itemUrl, sceneUrl);
  const region = analyzed?.region ?? null;
  const prompt = buildPrompt({
    mode,
    note,
    itemSummary: analyzed?.itemSummary ?? "",
    sceneSummary: analyzed?.sceneSummary ?? "",
    regionNote: region?.note ?? "",
  });

  const points = Math.max(0, Math.round((await loadBillingPoints()).get("image_generate") ?? 8));
  const steps: ItemSwapStep[] = [
    {
      key: "recognize",
      status: region ? "succeeded" : "skipped",
      note: region ? "已识别商品与场景区域" : "视觉模型未配置或未返回区域，直接按提示词重绘",
    },
    { key: "mask", status: "pending", note: "" },
    { key: "repaint", status: "pending", note: "" },
    { key: "blend", status: "pending", note: "" },
  ];

  const [row] = await db
    .insert(runs)
    .values({
      userId,
      kind: "tool",
      recipeKey: ITEM_SWAP_RECIPE,
      productId,
      status: "succeeded",
      inputs: { mode, item_url: itemUrl, scene_url: sceneUrl },
      output: {
        mode,
        item_url: itemUrl,
        scene_url: sceneUrl,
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
      } satisfies Partial<ItemSwapRun>,
    })
    .returning();
  if (!row) throw httpError("替换方案写入失败");
  const productName = product.title || "商品";

  if (!region) {
    return {
      run: await mutateRun(userId, productId, row.id, (current) => {
        setStep(current, "mask", "skipped", "缺少可用区域，跳过蒙版预览");
      }),
      points,
    };
  }

  try {
    const maskUrl = await buildMaskPreview(row.id, sceneUrl, region);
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

export async function generateItemSwapCandidates(
  userId: number,
  productId: number,
  input: { run_id: number; count?: number; force?: boolean },
): Promise<ItemSwapRun> {
  const run = await getItemSwapRun(userId, productId, input.run_id);
  if (!run) throw httpError("替换方案不存在", 404);
  const active = run.candidates.some((item) => item.state === "running");
  if (active && !input.force) throw httpError("候选正在生成，请稍候", 409);

  const count = Math.max(1, Math.min(ITEM_SWAP_MAX_CANDIDATES, Math.trunc(Number(input.count) || 2)));
  const referenceUrls = await absoluteMediaUrls([run.item_url, run.scene_url]);
  const created: { task_id: number; url: string }[] = [];
  for (let index = 0; index < count; index += 1) {
    const billing = await resolveGenerationBilling({
      type: "image",
      scene: "image_generate",
      resolution: "2k",
      count: 1,
      remark: `${modeLabel(run.mode)}候选`,
    });
    const task = await createGeneration(userId, {
      type: "image",
      prompt: run.prompt,
      referenceUrls: referenceUrls.filter(Boolean),
      options: {
        product_id: productId,
        recipe_key: ITEM_SWAP_RECIPE,
        item_swap_run_id: run.run_id,
        aspect_ratio: run.aspect_ratio,
        resolution: "2k",
        count: "1",
        variation: index + 1,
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
    created.push({ task_id: task.id, url });
  }

  return mutateRun(userId, productId, run.run_id, (current) => {
    const at = Math.floor(Date.now() / 1000);
    for (const item of created) {
      current.candidates.unshift({
        task_id: item.task_id,
        url: item.url,
        state: "running",
        at,
      });
    }
    current.candidates = current.candidates.slice(0, CANDIDATE_LIMIT);
    setStep(current, "repaint", "running", `已提交 ${created.length} 个替换任务`);
    setStep(current, "blend", "pending", "");
  });
}

async function settleCandidates(userId: number, run: ItemSwapRun): Promise<boolean> {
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

export async function refreshItemSwap(
  userId: number,
  productId: number,
  runId: number,
): Promise<ItemSwapRun> {
  const run = await getItemSwapRun(userId, productId, runId);
  if (!run) throw httpError("替换方案不存在", 404);
  const settled = await settleCandidates(userId, run);
  const generating = run.candidates.some((item) => item.state === "running");
  if (!settled && !generating) return run;

  const ready = run.candidates.filter((item) => item.state === "succeeded" && item.url);
  const failed = run.candidates.filter((item) => item.state === "failed").length;
  let sheetUrl = run.sheet_url;
  let blendStatus: ItemSwapStepStatus = generating ? "running" : "pending";
  let blendNote = generating ? "等待候选生成完成后拼版对比" : "";
  if (!generating && ready.length) {
    try {
      sheetUrl = await buildContactSheet({
        urls: ready.map((item) => item.url),
        folder: STORE_FOLDER,
        name: `item-swap-${run.run_id}-sheet.jpg`,
      });
      blendStatus = "succeeded";
      blendNote = `${ready.length} 个候选已拼版，可对比边缘与光影`;
    } catch {
      blendStatus = "failed";
      blendNote = "候选拼版失败，可单张查看";
    }
  } else if (!generating) {
    blendStatus = "failed";
    blendNote = "候选全部生成失败，请重试";
  }

  return mutateRun(userId, productId, runId, (current) => {
    current.candidates = run.candidates;
    current.sheet_url = sheetUrl;
    setStep(
      current,
      "repaint",
      generating ? "running" : failed && !ready.length ? "failed" : "succeeded",
      generating ? "候选生成中" : failed && !ready.length ? `${failed} 个任务失败` : "替换生成完成",
    );
    setStep(current, "blend", blendStatus, blendNote || stepNote(current, "blend"));
  });
}

export async function selectItemSwapCandidate(
  userId: number,
  productId: number,
  input: { run_id: number; task_id: number },
): Promise<ItemSwapRun> {
  const run = await getItemSwapRun(userId, productId, input.run_id);
  if (!run) throw httpError("替换方案不存在", 404);
  const candidate = run.candidates.find((item) => item.task_id === input.task_id);
  if (!candidate) throw httpError("候选图不存在", 404);
  return mutateRun(userId, productId, run.run_id, (current) => {
    current.selected_task_id = candidate.task_id;
  });
}
