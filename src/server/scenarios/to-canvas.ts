import { and, asc, eq } from "drizzle-orm";

import { db } from "@/server/db";
import {
  imageProjectEdges,
  imageProjectNodes,
  imageProjects,
  runSteps,
  runs,
} from "@/server/db/schema";
import { PlatformError } from "@/server/platform-error";

export type ToCanvasInput = {
  userId: number;
  runId: number;
  title?: string;
};

export type ToCanvasResult = {
  projectId: number;
  nodeCount: number;
  edgeCount: number;
};

type NodeInsert = {
  key: string;
  type: string;
  title: string;
  content: string;
  mediaUrl: string;
  meta: Record<string, unknown>;
  x: number;
  y: number;
  width: number;
  height: number;
};

type EdgeInsert = { source: string; target: string };

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function collectMedia(
  value: unknown,
  key: "images" | "videos",
  out: Set<string>,
  depth = 0,
): void {
  if (depth > 6 || out.size >= 40) return;
  if (Array.isArray(value)) {
    value.forEach((item) => collectMedia(item, key, out, depth + 1));
    return;
  }
  if (!value || typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  const media = record[key];
  if (Array.isArray(media)) {
    media.forEach((item) => {
      if (typeof item === "string" && item.trim()) out.add(item.trim());
      else if (item && typeof item === "object") {
        const url = (item as Record<string, unknown>).url;
        if (typeof url === "string" && url.trim()) out.add(url.trim());
      }
    });
  }
  Object.entries(record).forEach(([childKey, child]) => {
    if (childKey === key) return;
    collectMedia(child, key, out, depth + 1);
  });
}

function inputKind(key: string): "image" | "video" | "text" {
  const lower = key.toLowerCase();
  if (lower.includes("video")) return "video";
  if (/(image|img|photo|cover|picture|url)/.test(lower)) return "image";
  return "text";
}

function dependsOnMap(manifestSnapshot: unknown): Map<string, string[]> {
  const manifest = asObject(manifestSnapshot);
  const steps = Array.isArray(manifest.steps) ? manifest.steps : [];
  const map = new Map<string, string[]>();
  steps.forEach((step) => {
    const record = asObject(step);
    const key = typeof record.stepKey === "string" ? record.stepKey : "";
    if (!key) return;
    const deps = Array.isArray(record.dependsOn)
      ? record.dependsOn.filter((item): item is string => typeof item === "string")
      : [];
    map.set(key, deps);
  });
  return map;
}

/**
 * 把场景 Run 的输入与步骤输出转成一张新画布：
 * 输入节点 → 可继续重跑的生成/文本节点 → 预览节点，保留步骤依赖。
 */
export async function runToCanvas(input: ToCanvasInput): Promise<ToCanvasResult> {
  const runId = Number(input.runId);
  if (!Number.isInteger(runId) || runId <= 0) {
    throw new PlatformError("INVALID_INPUT", "运行 ID 错误");
  }
  const [run] = await db
    .select()
    .from(runs)
    .where(and(eq(runs.id, runId), eq(runs.userId, input.userId)))
    .limit(1);
  if (!run) throw new PlatformError("RUN_NOT_FOUND", "运行不存在", 404);

  const steps = await db
    .select()
    .from(runSteps)
    .where(eq(runSteps.runId, runId))
    .orderBy(asc(runSteps.orderIndex), asc(runSteps.id));

  const deps = dependsOnMap(run.manifestSnapshot);
  const nodes: NodeInsert[] = [];
  const edges: EdgeInsert[] = [];
  const stepNodeKeys = new Map<string, string>();
  const entrySteps = new Set<string>();

  const inputs = asObject(run.inputs);
  let inputIndex = 0;
  for (const [key, raw] of Object.entries(inputs)) {
    if (typeof raw !== "string" || !raw.trim() || raw.trim().startsWith("$")) continue;
    const kind = inputKind(key);
    inputIndex += 1;
    nodes.push({
      key: `run_input_${inputIndex}`,
      type: kind === "image" ? "upload_image" : kind === "video" ? "upload_video" : "prompt",
      title: key,
      content: kind === "text" ? raw.trim().slice(0, 4000) : "",
      mediaUrl: kind === "text" ? "" : raw.trim(),
      meta: { source: "run_input", field: key },
      x: 80,
      y: 140 + inputIndex * 260,
      width: kind === "text" ? 320 : 280,
      height: kind === "text" ? 220 : 250,
    });
  }
  const inputKeys = nodes.map((node) => node.key);

  let stepIndex = 0;
  for (const step of steps) {
    const snapshot = step.outputSnapshot;
    const empty =
      snapshot === null ||
      snapshot === undefined ||
      snapshot === "" ||
      (typeof snapshot === "object" && !Array.isArray(snapshot) && !Object.keys(snapshot).length);
    if (empty) continue;

    const images = new Set<string>();
    const videos = new Set<string>();
    collectMedia(snapshot, "images", images);
    collectMedia(snapshot, "videos", videos);
    const imageList = [...images];
    const videoList = [...videos];
    const text = typeof snapshot === "string" ? snapshot : "";

    const type = imageList.length ? "image_generate" : videoList.length ? "video_generate" : "llm_text";
    const output =
      imageList.length
        ? { images: imageList }
        : videoList.length
          ? { videos: videoList }
          : text
            ? { text }
            : { json: snapshot };
    const nodeKey = `run_step_${step.id}`;
    const y = 140 + stepIndex * 320;
    nodes.push({
      key: nodeKey,
      type,
      title: step.stepKey,
      content: (step.promptSnapshot || text).trim().slice(0, 4000),
      mediaUrl: imageList[0] ?? videoList[0] ?? "",
      meta: {
        output,
        source_run_step_id: step.id,
        step_key: step.stepKey,
      },
      x: 440,
      y,
      width: 320,
      height: 320,
    });
    stepNodeKeys.set(step.stepKey, nodeKey);
    if (!(deps.get(step.stepKey) ?? []).length) entrySteps.add(step.stepKey);

    const previewType =
      imageList.length > 1
        ? "images_preview"
        : imageList.length
          ? "image_preview"
          : videoList.length
            ? "video_preview"
            : "text_preview";
    const previewKey = `run_preview_${step.id}`;
    nodes.push({
      key: previewKey,
      type: previewType,
      title: `${step.stepKey} 结果`,
      content: "",
      mediaUrl: "",
      meta: {},
      x: 820,
      y,
      width: 300,
      height: 300,
    });
    edges.push({ source: nodeKey, target: previewKey });
    stepIndex += 1;
  }

  if (!stepNodeKeys.size) {
    throw new PlatformError("INVALID_INPUT", "运行结果为空，无法导入画布", 400);
  }

  deps.forEach((parents, stepKey) => {
    const target = stepNodeKeys.get(stepKey);
    if (!target) return;
    parents.forEach((parent) => {
      const source = stepNodeKeys.get(parent);
      if (source) edges.push({ source, target });
    });
  });

  entrySteps.forEach((stepKey) => {
    const target = stepNodeKeys.get(stepKey);
    if (!target) return;
    inputKeys.forEach((source) => edges.push({ source, target }));
  });

  const [project] = await db
    .insert(imageProjects)
    .values({
      userId: input.userId,
      title: (input.title?.trim() || `场景结果 #${run.id}`).slice(0, 128),
      description: `由运行 #${run.id} 导入，可继续调整后重跑`,
    })
    .returning();
  if (!project) throw new Error("创建画布项目失败");

  const inserted = await db
    .insert(imageProjectNodes)
    .values(
      nodes.map((node) => ({
        projectId: project.id,
        type: node.type,
        title: node.title,
        content: node.content,
        mediaUrl: node.mediaUrl,
        meta: node.meta,
        x: node.x,
        y: node.y,
        width: node.width,
        height: node.height,
      })),
    )
    .returning({ id: imageProjectNodes.id });

  const keyToId = new Map<string, number>();
  nodes.forEach((node, index) => {
    const row = inserted[index];
    if (row) keyToId.set(node.key, row.id);
  });

  const seen = new Set<string>();
  const edgeRows = edges
    .map((edge) => {
      const sourceNodeId = keyToId.get(edge.source);
      const targetNodeId = keyToId.get(edge.target);
      if (!sourceNodeId || !targetNodeId || sourceNodeId === targetNodeId) return null;
      const signature = `${sourceNodeId}:${targetNodeId}`;
      if (seen.has(signature)) return null;
      seen.add(signature);
      return {
        projectId: project.id,
        sourceNodeId,
        targetNodeId,
        sourceHandle: "",
        label: "",
      };
    })
    .filter((value): value is NonNullable<typeof value> => Boolean(value));
  if (edgeRows.length) await db.insert(imageProjectEdges).values(edgeRows);

  return {
    projectId: project.id,
    nodeCount: nodes.length,
    edgeCount: edgeRows.length,
  };
}
