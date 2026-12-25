import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";

import { analyzeImageWithVision, optionalScene } from "@/server/ai";
import { db } from "@/server/db";
import {
  aiTasks,
  imageProjectEdges,
  imageProjectNodes,
  imageProjects,
  runSteps,
  runs,
} from "@/server/db/schema";
import { createGeneration, settleGenerationRecord } from "@/server/creations";
import { resolveGenerationBilling } from "@/server/billing-points";
import { CanvasTrace, completeCanvasStep } from "@/server/runs/canvas-trace";
import { DEFAULT_IMAGE_ASPECT_RATIO } from "@/lib/aspect-ratios";
import {
  LEGACY_NODE_LABELS,
  WORKFLOW_NODE_SPECS,
  isWorkflowNodeType,
  type WorkflowNodeType,
} from "@/lib/workflow";

const MAX_IMPORT_NODES = 200;
const MAX_IMPORT_EDGES = 500;

function toSeconds(value: Date): number {
  return Math.floor(value.getTime() / 1000);
}

export function toImageProject(row: typeof imageProjects.$inferSelect) {
  return {
    id: row.id,
    user_id: row.userId,
    title: row.title,
    description: row.description,
    cover_url: row.coverUrl,
    viewport: (row.viewport as { x: number; y: number; zoom: number }) ?? { x: 0, y: 0, zoom: 1 },
    is_public: row.isPublic,
    is_official: row.isOfficial,
    create_time: toSeconds(row.createTime),
    update_time: toSeconds(row.updateTime),
  };
}

export function toImageNode(row: typeof imageProjectNodes.$inferSelect) {
  return {
    id: row.id,
    project_id: row.projectId,
    type: row.type,
    title: row.title,
    content: row.content,
    media_url: row.mediaUrl,
    meta: (row.meta as Record<string, unknown>) ?? {},
    x: row.x,
    y: row.y,
    width: row.width,
    height: row.height,
  };
}

export function toImageEdge(row: typeof imageProjectEdges.$inferSelect) {
  return {
    id: row.id,
    project_id: row.projectId,
    source_node_id: row.sourceNodeId,
    target_node_id: row.targetNodeId,
    source_handle: row.sourceHandle ?? "",
    label: row.label,
    meta: (row.meta as Record<string, unknown>) ?? {},
  };
}

async function nodeCounts(projectIds: number[]): Promise<Map<number, number>> {
  const map = new Map<number, number>();
  if (!projectIds.length) return map;
  const rows = await db
    .select({ projectId: imageProjectNodes.projectId, id: imageProjectNodes.id })
    .from(imageProjectNodes)
    .where(inArray(imageProjectNodes.projectId, projectIds));
  rows.forEach((row) => map.set(row.projectId, (map.get(row.projectId) ?? 0) + 1));
  return map;
}

export async function listImageProjects(userId: number) {
  const rows = await db
    .select()
    .from(imageProjects)
    .where(eq(imageProjects.userId, userId))
    .orderBy(desc(imageProjects.updateTime), desc(imageProjects.id));
  const counts = await nodeCounts(rows.map((row) => row.id));
  return rows.map((row) => ({
    ...toImageProject(row),
    node_count: counts.get(row.id) ?? 0,
    owner_name: "",
    can_edit: true,
  }));
}

/** 官方模板 + 其他用户标记为全员可用的工作流 */
export async function listWorkflowTemplates(userId: number) {
  const rows = await db
    .select()
    .from(imageProjects)
    .where(or(eq(imageProjects.isOfficial, true), eq(imageProjects.isPublic, true)))
    .orderBy(desc(imageProjects.isOfficial), desc(imageProjects.updateTime))
    .limit(200);

  const visible = rows.filter((row) => row.isOfficial || row.userId !== userId);
  const counts = await nodeCounts(visible.map((row) => row.id));
  return visible.map((row) => ({
    ...toImageProject(row),
    node_count: counts.get(row.id) ?? 0,
    owner_name: "",
    can_edit: false,
  }));
}

type ProjectRow = typeof imageProjects.$inferSelect;

async function loadAccessibleProject(
  userId: number,
  id: number,
): Promise<{ project: ProjectRow; canEdit: boolean }> {
  const rows = await db.select().from(imageProjects).where(eq(imageProjects.id, id)).limit(1);
  const project = rows[0];
  if (!project) throw new Error("工作流不存在");
  const canEdit = project.userId === userId;
  if (!canEdit && !project.isPublic && !project.isOfficial) throw new Error("工作流不存在");
  return { project, canEdit };
}

export type CanvasRunSummary = {
  id: number;
  kind: string;
  status: string;
  output: Record<string, unknown>;
  error: string;
  startedAt: Date | null;
  finishedAt: Date | null;
};

export type CanvasStepSummary = {
  id: number;
  runId: number;
  stepKey: string;
  orderIndex: number;
  stepKind: string;
  status: string;
  inputSnapshot: Record<string, unknown>;
  outputSnapshot: Record<string, unknown>;
  error: string;
  aiTaskId: number | null;
  startedAt: Date | null;
  finishedAt: Date | null;
};

type LoadedCanvasRun = { run: CanvasRunSummary | null; steps: CanvasStepSummary[] };

function toStepSummary(row: typeof runSteps.$inferSelect): CanvasStepSummary {
  return {
    id: row.id,
    runId: row.runId,
    stepKey: row.stepKey,
    orderIndex: row.orderIndex,
    stepKind: row.stepKind,
    status: row.status,
    inputSnapshot: (row.inputSnapshot as Record<string, unknown> | null) ?? {},
    outputSnapshot: (row.outputSnapshot as Record<string, unknown> | null) ?? {},
    error: row.error,
    aiTaskId: row.aiTaskId,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

function stepNodeId(step: CanvasStepSummary): number {
  const nodeId = Number(step.inputSnapshot.node_id);
  return Number.isInteger(nodeId) && nodeId > 0 ? nodeId : 0;
}

function runStateOfStep(status: string): string {
  if (status === "succeeded") return "done";
  if (status === "failed") return "failed";
  if (status === "skipped") return "skipped";
  if (status === "running" || status === "waiting_async") return "running";
  return "queued";
}

function taskOutput(record: typeof aiTasks.$inferSelect): Record<string, unknown> {
  const assets = (Array.isArray(record.assets) ? record.assets : []) as Array<{ url?: string }>;
  const urls = assets.map((asset) => asset.url || "").filter(Boolean);
  const images = urls.filter((url) => !/\.(mp4|webm|mov)(\?|$)/i.test(url));
  const videos = urls.filter((url) => /\.(mp4|webm|mov)(\?|$)/i.test(url));
  return { ...(images.length ? { images } : {}), ...(videos.length ? { videos } : {}) };
}

/** 画布 Run 通过 runs.inputs.project_id 关联到 image_projects（runs.project_id 指向旧 projects 表）。 */
async function loadLatestCanvasRun(
  projectOwnerId: number,
  projectId: number,
): Promise<LoadedCanvasRun> {
  const [row] = await db
    .select()
    .from(runs)
    .where(
      and(
        eq(runs.userId, projectOwnerId),
        eq(runs.kind, "canvas"),
        sql`${runs.inputs}->>'project_id' = ${String(projectId)}`,
      ),
    )
    .orderBy(desc(runs.id))
    .limit(1);
  if (!row) return { run: null, steps: [] };

  const stepRows = await db
    .select()
    .from(runSteps)
    .where(eq(runSteps.runId, row.id))
    .orderBy(asc(runSteps.orderIndex), asc(runSteps.id));

  return {
    run: {
      id: row.id,
      kind: row.kind,
      status: row.status,
      output: (row.output as Record<string, unknown> | null) ?? {},
      error: row.error,
      startedAt: row.startedAt,
      finishedAt: row.finishedAt,
    },
    steps: stepRows.map(toStepSummary),
  };
}

async function hydrateGenerationNodes(
  rows: (typeof imageProjectNodes.$inferSelect)[],
  projectOwnerId: number,
  steps: CanvasStepSummary[],
  run: CanvasRunSummary | null,
): Promise<{ nodes: ReturnType<typeof toImageNode>[]; changed: boolean }> {
  const isGenerationNode = (type: string) =>
    type === "generation" || type === "image_generate" || type === "video_generate";

  const stepTaskIds = Array.from(
    new Set(
      steps
        .map((step) => step.aiTaskId)
        .filter((value): value is number => typeof value === "number" && value > 0),
    ),
  );
  // Phase 2 之前的历史任务只有节点 meta.provider_task_id，保留兜底
  const legacyProviderIds = rows
    .map((row) => String((row.meta as Record<string, unknown> | null)?.provider_task_id || ""))
    .filter(Boolean);

  const taskById = new Map<number, typeof aiTasks.$inferSelect>();
  const taskByProviderId = new Map<string, typeof aiTasks.$inferSelect>();
  if (stepTaskIds.length || legacyProviderIds.length) {
    const taskFilter =
      stepTaskIds.length && legacyProviderIds.length
        ? or(
            inArray(aiTasks.id, stepTaskIds),
            inArray(aiTasks.providerTaskId, legacyProviderIds),
          )
        : stepTaskIds.length
          ? inArray(aiTasks.id, stepTaskIds)
          : inArray(aiTasks.providerTaskId, legacyProviderIds);
    const load = () =>
      db
        .select()
        .from(aiTasks)
        .where(and(eq(aiTasks.userId, projectOwnerId), taskFilter));
    let records = await load();
    // 画布轮询时顺带推动服务商任务，最多 5 秒一次，避免直连上游过于频繁
    const due = records.filter(
      (record) => record.state === "running" && Date.now() - record.updateTime.getTime() > 5000,
    );
    if (due.length) {
      await Promise.all(due.map((record) => settleGenerationRecord(record.id).catch(() => null)));
      records = await load();
    }
    records.forEach((record) => {
      taskById.set(record.id, record);
      taskByProviderId.set(record.providerTaskId, record);
    });
  }

  const OPEN_STEP_STATUSES = new Set(["pending", "running", "waiting_async"]);
  const completions = steps
    .map((step) => ({
      step,
      record: step.aiTaskId ? taskById.get(step.aiTaskId) : undefined,
    }))
    .filter(
      (item): item is { step: CanvasStepSummary; record: typeof aiTasks.$inferSelect } =>
        Boolean(item.record) && OPEN_STEP_STATUSES.has(item.step.status),
    );
  let changed = false;
  if (completions.length) {
    await Promise.all(
      completions.map(({ step, record }) => {
        const state = record.state;
        if (state === "succeeded" || state === "success") {
          changed = true;
          return completeCanvasStep({
            runId: step.runId,
            stepId: step.id,
            status: "succeeded",
            output: taskOutput(record),
          });
        }
        if (state === "failed" || state === "error" || state === "expired") {
          changed = true;
          return completeCanvasStep({ runId: step.runId, stepId: step.id, status: "failed", error: record.message });
        }
        if (state === "canceled") {
          changed = true;
          return completeCanvasStep({ runId: step.runId, stepId: step.id, status: "skipped", error: record.message });
        }
        return Promise.resolve();
      }),
    );
  }

  // 本轮刚收口的 Step 需要以最新状态展示，避免同一响应里节点仍在运行
  let activeSteps = steps;
  const runId = steps[0]?.runId;
  if (changed && runId) {
    const refreshed = await db
      .select()
      .from(runSteps)
      .where(eq(runSteps.runId, runId))
      .orderBy(asc(runSteps.orderIndex), asc(runSteps.id));
    activeSteps = refreshed.map(toStepSummary);
  }

  const stepByNode = new Map<number, CanvasStepSummary>();
  for (const step of activeSteps) {
    const nodeId = stepNodeId(step);
    if (!nodeId) continue;
    const prev = stepByNode.get(nodeId);
    if (!prev || step.orderIndex >= prev.orderIndex) stepByNode.set(nodeId, step);
  }

  const nodes = rows.map((row) => {
    const node = toImageNode(row);
    const step = stepByNode.get(node.id);
    const meta: Record<string, unknown> = { ...node.meta };
    if (step) {
      meta.run_state = runStateOfStep(step.status);
      meta.run_step_id = step.id;
      if (step.error) meta.error = step.error;
      else if (step.status === "succeeded" || step.status === "skipped") meta.error = "";
      if (Object.keys(step.outputSnapshot).length) meta.output = step.outputSnapshot;
    } else if (run) {
      // 有 Run 但该节点未参与本次运行：清掉历史运行态，避免显示上一次的状态
      for (const key of ["run_state", "run_id", "run_step_id", "output", "error", "message"]) {
        delete meta[key];
      }
    }

    const record =
      (step?.aiTaskId ? taskById.get(step.aiTaskId) : undefined) ??
      (meta.provider_task_id ? taskByProviderId.get(String(meta.provider_task_id)) : undefined);

    if (!record || !isGenerationNode(node.type)) {
      return step ? { ...node, meta } : node;
    }

    const assets = (Array.isArray(record.assets) ? record.assets : []) as Array<{ url?: string; mime?: string }>;
    const urls = assets.map((asset) => asset.url || "").filter(Boolean);
    const output = taskOutput(record);
    const runState =
      record.state === "succeeded" || record.state === "success"
        ? "done"
        : record.state === "failed" || record.state === "error" || record.state === "expired"
          ? "failed"
          : record.state === "canceled"
            ? "skipped"
            : record.state === "queued"
              ? "running"
              : record.state;
    // Step 是运行态主来源；任务记录只补全服务商实时状态与产物
    const stepState = meta.run_state ? String(meta.run_state) : "";
    if (!step || stepState === "running" || stepState === "queued") {
      meta.run_state = runState;
    }
    return {
      ...node,
      media_url: node.media_url || urls[0] || "",
      meta: {
        ...meta,
        state: record.state,
        assets,
        message: record.message,
        ...(meta.run_state === "failed" ? { error: record.message } : {}),
        output: {
          ...(typeof meta.output === "object" && meta.output ? meta.output : {}),
          ...output,
        },
      },
    };
  });

  return { nodes, changed };
}

export async function getImageProject(userId: number, id: number) {
  const { project, canEdit } = await loadAccessibleProject(userId, id);

  const [nodes, edges, latest] = await Promise.all([
    db
      .select()
      .from(imageProjectNodes)
      .where(eq(imageProjectNodes.projectId, id))
      .orderBy(asc(imageProjectNodes.id)),
    db
      .select()
      .from(imageProjectEdges)
      .where(eq(imageProjectEdges.projectId, id))
      .orderBy(asc(imageProjectEdges.id)),
    loadLatestCanvasRun(project.userId, id),
  ]);

  const hydrated = await hydrateGenerationNodes(nodes, project.userId, latest.steps, latest.run);
  // 轮询推动异步任务完成后，Step/Run 状态已变化，需要重新取摘要
  const settled = hydrated.changed ? await loadLatestCanvasRun(project.userId, id) : latest;

  return {
    ...toImageProject(project),
    node_count: nodes.length,
    owner_name: "",
    can_edit: canEdit,
    nodes: hydrated.nodes,
    edges: edges.map(toImageEdge),
    run: settled.run,
    steps: settled.steps,
  };
}

export async function createImageProject(userId: number, title: string) {
  const [row] = await db
    .insert(imageProjects)
    .values({ userId, title: (title || "未命名工作流").slice(0, 128) })
    .returning();
  if (!row) throw new Error("创建工作流失败");
  return getImageProject(userId, row.id);
}

export async function deleteImageProject(userId: number, id: number) {
  const rows = await db
    .select({ id: imageProjects.id })
    .from(imageProjects)
    .where(and(eq(imageProjects.id, id), eq(imageProjects.userId, userId)))
    .limit(1);
  if (!rows.length) throw new Error("工作流不存在");

  await db.delete(imageProjectEdges).where(eq(imageProjectEdges.projectId, id));
  await db.delete(imageProjectNodes).where(eq(imageProjectNodes.projectId, id));
  await db.delete(imageProjects).where(eq(imageProjects.id, id));
}

export async function updateImageProject(
  userId: number,
  id: number,
  input: {
    title?: string;
    description?: string;
    viewport?: { x: number; y: number; zoom: number };
  },
) {
  const rows = await db
    .select({ id: imageProjects.id })
    .from(imageProjects)
    .where(and(eq(imageProjects.id, id), eq(imageProjects.userId, userId)))
    .limit(1);
  if (!rows.length) throw new Error("工作流不存在");

  await db
    .update(imageProjects)
    .set({
      ...(input.title !== undefined ? { title: input.title.slice(0, 128) || "未命名工作流" } : {}),
      ...(input.description !== undefined ? { description: input.description.slice(0, 500) } : {}),
      ...(input.viewport !== undefined ? { viewport: input.viewport } : {}),
      updateTime: new Date(),
    })
    .where(eq(imageProjects.id, id));

  return getImageProject(userId, id);
}

export async function updateImageNode(
  userId: number,
  projectId: number,
  nodeId: number,
  input: Partial<{
    title: string;
    content: string;
    media_url: string;
    x: number;
    y: number;
    width: number;
    height: number;
    meta: Record<string, unknown>;
  }>,
) {
  await assertEditable(userId, projectId);

  const [row] = await db
    .update(imageProjectNodes)
    .set({
      ...(input.title !== undefined ? { title: input.title.slice(0, 128) } : {}),
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.media_url !== undefined ? { mediaUrl: input.media_url } : {}),
      ...(input.x !== undefined ? { x: Math.max(0, Math.round(input.x)) } : {}),
      ...(input.y !== undefined ? { y: Math.max(0, Math.round(input.y)) } : {}),
      ...(input.width !== undefined ? { width: clamp(Math.round(input.width), 200, 560) } : {}),
      ...(input.height !== undefined ? { height: clamp(Math.round(input.height), 140, 560) } : {}),
      ...(input.meta !== undefined ? { meta: input.meta } : {}),
      updateTime: new Date(),
    })
    .where(and(eq(imageProjectNodes.id, nodeId), eq(imageProjectNodes.projectId, projectId)))
    .returning();

  if (!row) throw new Error("节点不存在");
  await touchProject(projectId);
  return toImageNode(row);
}

export async function deleteImageNode(userId: number, projectId: number, nodeId: number) {
  await assertEditable(userId, projectId);
  await db
    .delete(imageProjectEdges)
    .where(
      and(
        eq(imageProjectEdges.projectId, projectId),
        or(eq(imageProjectEdges.sourceNodeId, nodeId), eq(imageProjectEdges.targetNodeId, nodeId)),
      ),
    );
  await db
    .delete(imageProjectNodes)
    .where(and(eq(imageProjectNodes.id, nodeId), eq(imageProjectNodes.projectId, projectId)));
  await touchProject(projectId);
  return { id: nodeId };
}

export async function createImageEdge(
  userId: number,
  projectId: number,
  input: {
    source_node_id: number;
    target_node_id: number;
    source_handle?: string;
    label?: string;
  },
) {
  await assertEditable(userId, projectId);
  if (input.source_node_id === input.target_node_id) throw new Error("不能连接节点自身");
  const handle = (input.source_handle ?? "").trim().slice(0, 32);

  const rows = await db
    .select({ id: imageProjectNodes.id })
    .from(imageProjectNodes)
    .where(eq(imageProjectNodes.projectId, projectId));
  const ids = new Set(rows.map((row) => row.id));
  if (!ids.has(input.source_node_id) || !ids.has(input.target_node_id)) {
    throw new Error("连线节点不存在");
  }

  const existing = await db
    .select({ id: imageProjectEdges.id })
    .from(imageProjectEdges)
    .where(
      and(
        eq(imageProjectEdges.projectId, projectId),
        eq(imageProjectEdges.sourceNodeId, input.source_node_id),
        eq(imageProjectEdges.targetNodeId, input.target_node_id),
        eq(imageProjectEdges.sourceHandle, handle),
      ),
    )
    .limit(1);
  if (existing[0]) throw new Error("这两个节点已经连接");

  const [row] = await db
    .insert(imageProjectEdges)
    .values({
      projectId,
      sourceNodeId: input.source_node_id,
      targetNodeId: input.target_node_id,
      sourceHandle: handle,
      label: (input.label ?? "").slice(0, 64),
    })
    .returning();
  if (!row) throw new Error("创建连线失败");
  await touchProject(projectId);
  return toImageEdge(row);
}

export async function deleteImageEdge(userId: number, projectId: number, edgeId: number) {
  await assertEditable(userId, projectId);
  await db
    .delete(imageProjectEdges)
    .where(and(eq(imageProjectEdges.id, edgeId), eq(imageProjectEdges.projectId, projectId)));
  await touchProject(projectId);
  return { id: edgeId };
}

export async function duplicateImageProject(userId: number, id: number) {
  const source = await getImageProject(userId, id);
  const [project] = await db
    .insert(imageProjects)
    .values({
      userId,
      title: `${source.title} 副本`.slice(0, 128),
      description: source.description,
      coverUrl: source.cover_url,
      viewport: source.viewport,
    })
    .returning();
  if (!project) throw new Error("复制工作流失败");

  const keyToId = new Map<number, number>();
  if (source.nodes.length) {
    const inserted = await db
      .insert(imageProjectNodes)
      .values(
        source.nodes.map((node) => ({
          projectId: project.id,
          type: node.type,
          title: node.title,
          content: node.content,
          mediaUrl: node.media_url,
          x: node.x,
          y: node.y,
          width: node.width,
          height: node.height,
          meta: stripRunMeta(node.meta),
        })),
      )
      .returning({ id: imageProjectNodes.id });
    source.nodes.forEach((node, index) => {
      if (inserted[index]) keyToId.set(node.id, inserted[index].id);
    });
  }

  const edgeValues = source.edges
    .map((edge) => {
      const sourceId = keyToId.get(edge.source_node_id);
      const targetId = keyToId.get(edge.target_node_id);
      if (!sourceId || !targetId) return null;
      return {
        projectId: project.id,
        sourceNodeId: sourceId,
        targetNodeId: targetId,
        sourceHandle: edge.source_handle,
        label: edge.label,
      };
    })
    .filter((value): value is NonNullable<typeof value> => Boolean(value));
  if (edgeValues.length) await db.insert(imageProjectEdges).values(edgeValues);

  return getImageProject(userId, project.id);
}

type ImportNode = {
  key?: string;
  type?: string;
  title?: string;
  content?: string;
  media_url?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  meta?: Record<string, unknown>;
};

type ImportEdge = {
  source?: string | number;
  target?: string | number;
  source_handle?: string;
  label?: string;
};

export async function importWorkflow(
  userId: number,
  payload: {
    title?: string;
    description?: string;
    nodes?: ImportNode[];
    edges?: ImportEdge[];
  },
) {
  const rawNodes = Array.isArray(payload.nodes) ? payload.nodes.slice(0, MAX_IMPORT_NODES) : [];
  const rawEdges = Array.isArray(payload.edges) ? payload.edges.slice(0, MAX_IMPORT_EDGES) : [];
  if (!rawNodes.length) throw new Error("导入文件里没有节点");

  const knownTypes = new Set<string>([
    ...Object.keys(WORKFLOW_NODE_SPECS),
    ...Object.keys(LEGACY_NODE_LABELS),
  ]);

  const nodes = rawNodes.map((node, index) => {
    const type = typeof node.type === "string" ? node.type.toLowerCase() : "";
    if (!knownTypes.has(type)) throw new Error(`第 ${index + 1} 个节点类型不支持：${node.type || "空"}`);
    return {
      key: node.key || String(index + 1),
      type,
      title: typeof node.title === "string" ? node.title.slice(0, 128) : "",
      content: typeof node.content === "string" ? node.content : "",
      mediaUrl: typeof node.media_url === "string" ? node.media_url : "",
      x: clamp(Number(node.x) || 80, 0, 20000),
      y: clamp(Number(node.y) || 140, 0, 20000),
      width: clamp(Number(node.width) || 280, 200, 560),
      height: clamp(Number(node.height) || 220, 140, 560),
      meta: node.meta && typeof node.meta === "object" && !Array.isArray(node.meta) ? node.meta : {},
    };
  });

  const [project] = await db
    .insert(imageProjects)
    .values({
      userId,
      title: (payload.title || "导入的工作流").slice(0, 128),
      description: (payload.description || "").slice(0, 500),
    })
    .returning();
  if (!project) throw new Error("创建导入工作流失败");

  const inserted = await db
    .insert(imageProjectNodes)
    .values(
      nodes.map((node) => ({
        projectId: project.id,
        type: node.type,
        title: node.title,
        content: node.content,
        mediaUrl: node.mediaUrl,
        x: node.x,
        y: node.y,
        width: node.width,
        height: node.height,
        meta: stripRunMeta(node.meta),
      })),
    )
    .returning({ id: imageProjectNodes.id });

  const keyToId = new Map<string, number>();
  nodes.forEach((node, index) => {
    if (inserted[index]) keyToId.set(String(node.key), inserted[index].id);
  });

  const edgeValues = rawEdges
    .map((edge) => {
      const sourceId = keyToId.get(String(edge.source ?? ""));
      const targetId = keyToId.get(String(edge.target ?? ""));
      if (!sourceId || !targetId || sourceId === targetId) return null;
      return {
        projectId: project.id,
        sourceNodeId: sourceId,
        targetNodeId: targetId,
        sourceHandle:
          typeof edge.source_handle === "string" ? edge.source_handle.trim().slice(0, 32) : "",
        label: typeof edge.label === "string" ? edge.label.slice(0, 64) : "",
      };
    })
    .filter((value): value is NonNullable<typeof value> => Boolean(value));
  if (edgeValues.length) await db.insert(imageProjectEdges).values(edgeValues);

  return getImageProject(userId, project.id);
}

function stripRunMeta(meta: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...meta };
  delete copy.output;
  delete copy.run_state;
  delete copy.run_id;
  delete copy.run_step_id;
  delete copy.ai_task_id;
  delete copy.state;
  delete copy.error;
  delete copy.provider_task_id;
  delete copy.message;
  delete copy.analysis;
  return copy;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

async function touchProject(projectId: number) {
  await db.update(imageProjects).set({ updateTime: new Date() }).where(eq(imageProjects.id, projectId));
}

async function assertEditable(userId: number, projectId: number) {
  const rows = await db
    .select({ id: imageProjects.id })
    .from(imageProjects)
    .where(and(eq(imageProjects.id, projectId), eq(imageProjects.userId, userId)))
    .limit(1);
  if (!rows.length) throw new Error("工作流不存在");
}

export async function createImageNode(
  userId: number,
  projectId: number,
  input: {
    type: string;
    title?: string;
    content?: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    meta?: Record<string, unknown>;
  },
) {
  await assertEditable(userId, projectId);

  const requested = (input.type || "").toLowerCase();
  const legacy = Object.prototype.hasOwnProperty.call(LEGACY_NODE_LABELS, requested);
  if (!isWorkflowNodeType(requested) && !legacy) throw new Error("不支持的节点类型");

  const spec = isWorkflowNodeType(requested) ? WORKFLOW_NODE_SPECS[requested as WorkflowNodeType] : null;
  const [row] = await db
    .insert(imageProjectNodes)
    .values({
      projectId,
      type: requested,
      title: (input.title || spec?.label || LEGACY_NODE_LABELS[requested] || "节点").slice(0, 128),
      content: input.content ?? "",
      x: Math.max(0, Math.round(input.x ?? 80)),
      y: Math.max(0, Math.round(input.y ?? 140)),
      width: input.width ?? spec?.width ?? 280,
      height: input.height ?? spec?.height ?? 220,
      meta: input.meta ?? {},
    })
    .returning();

  if (!row) throw new Error("创建节点失败");
  await touchProject(projectId);
  return toImageNode(row);
}

/* ------------------------- legacy helpers (old routes) -------------------- */

function analysisText(analysis: Record<string, unknown>, raw: string): string {
  const lines = Object.entries(analysis)
    .filter(([key]) => key !== "来源")
    .map(([key, value]) => {
      const text =
        typeof value === "string"
          ? value.trim()
          : Array.isArray(value)
            ? value.map((item) => String(item)).join("、")
            : value && typeof value === "object"
              ? JSON.stringify(value)
              : String(value ?? "").trim();
      return text ? `${key}：${text}` : "";
    })
    .filter(Boolean);
  return (lines.length ? lines.join("\n") : raw.trim()).slice(0, 2_000);
}

function promptFromAnalysis(analysis: Record<string, unknown>, fallback: string): string {
  const text = (key: string) => (typeof analysis[key] === "string" ? String(analysis[key]).trim() : "");
  const reusable = text("可复用提示词") || text("提示词");
  if (reusable) return reusable;

  const pieces = [
    text("主体"),
    text("场景"),
    text("构图"),
    text("光线"),
    text("色彩"),
    text("风格"),
    text("画质参数"),
  ].filter(Boolean);
  if (pieces.length) return `${pieces.join("，")}，商业摄影质感，干净构图，高细节`;
  if (fallback.trim()) return `${fallback.trim()}，商业摄影质感，干净构图，自然光，高细节`;
  return "商品主体清晰，干净背景，自然光，商业摄影质感，高细节";
}

async function addEdge(projectId: number, sourceNodeId: number, targetNodeId: number, label: string) {
  if (sourceNodeId === targetNodeId) return;
  await db.insert(imageProjectEdges).values({ projectId, sourceNodeId, targetNodeId, label });
}

export async function analyzeImageNode(
  userId: number,
  projectId: number,
  input: { fileName?: string; mediaUrl?: string; content?: string; x?: number; y?: number },
) {
  await assertEditable(userId, projectId);

  const content = input.content?.trim() || input.fileName || "参考图";
  const prompt = `${content}，商业短视频画面，干净构图，自然光，高细节`;
  const placeholderUrl = `https://trae-api-cn.mchost.guru/api/ide/v1/text_to_image?prompt=${encodeURIComponent(
    prompt,
  )}&image_size=square_hd`;
  const mediaUrl = input.mediaUrl || placeholderUrl;

  let analysis: Record<string, unknown> = { 主体: content, 风格: "商业短视频", 来源: "本地占位" };
  let raw = "";

  if (input.mediaUrl) {
    const result = await optionalScene(
      "vision_analyze",
      (config, report) => analyzeImageWithVision(config, input.mediaUrl!, report),
      { userId, capability: "vision.analyze" },
    );
    if (result) {
      analysis = result.data ? { ...result.data, 来源: "视觉模型" } : { 画面描述: result.raw, 来源: "视觉模型" };
      raw = result.raw;
    }
  }

  const baseX = Math.max(0, Math.round(input.x ?? 80));
  const baseY = Math.max(0, Math.round(input.y ?? 140));
  const analysisContent = analysisText(analysis, raw);
  const promptContent = promptFromAnalysis(analysis, content);

  const [imageNode] = await db
    .insert(imageProjectNodes)
    .values({
      projectId,
      type: "upload_image",
      title: input.fileName || "参考图片",
      content: `参考图：${content}`,
      mediaUrl,
      x: baseX,
      y: baseY,
      width: 280,
      height: 300,
      meta: { analysis, assets: [{ url: mediaUrl, file_name: input.fileName || "" }] },
    })
    .returning();

  const [analysisNode] = await db
    .insert(imageProjectNodes)
    .values({
      projectId,
      type: "analysis",
      title: "图片分析",
      content: analysisContent,
      x: baseX + 320,
      y: baseY,
      width: 300,
      height: 300,
      meta: {},
    })
    .returning();

  const [promptNode] = await db
    .insert(imageProjectNodes)
    .values({
      projectId,
      type: "prompt",
      title: "生成提示词",
      content: promptContent,
      x: baseX + 660,
      y: baseY,
      width: 320,
      height: 300,
      meta: {},
    })
    .returning();

  if (imageNode && analysisNode && promptNode) {
    await addEdge(projectId, imageNode.id, analysisNode.id, "图片解析");
    await addEdge(projectId, analysisNode.id, promptNode.id, "生成提示词");
  }

  await touchProject(projectId);
  return getImageProject(userId, projectId);
}

export async function generateProjectImage(
  userId: number,
  projectId: number,
  input: { nodeId: number; prompt: string; aspectRatio?: string; resolution?: string },
) {
  await assertEditable(userId, projectId);

  const [promptNode] = await db
    .select()
    .from(imageProjectNodes)
    .where(and(eq(imageProjectNodes.id, input.nodeId), eq(imageProjectNodes.projectId, projectId)))
    .limit(1);

  const resolution = input.resolution ?? "4k";
  const billing = await resolveGenerationBilling({
    type: "image",
    scene: "image_generate",
    resolution,
    count: 1,
    remark: "快捷生成 · 画布生图消耗",
  });
  const task = await createGeneration(userId, {
    type: "image",
    prompt: input.prompt,
    options: {
      aspect_ratio: input.aspectRatio ?? DEFAULT_IMAGE_ASPECT_RATIO,
      resolution,
      project_id: projectId,
      node_id: input.nodeId,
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

  const existing = await db
    .select({ id: imageProjectNodes.id })
    .from(imageProjectNodes)
    .where(and(eq(imageProjectNodes.projectId, projectId), eq(imageProjectNodes.type, "generation")));

  const assets = Array.isArray(task.assets) ? task.assets : [];
  const [generationNode] = await db
    .insert(imageProjectNodes)
    .values({
      projectId,
      type: "generation",
      title: "生成结果",
      content: input.prompt,
      mediaUrl: assets[0]?.url ?? "",
      x: (promptNode?.x ?? 80) + (promptNode?.width ?? 320) + 60,
      y: (promptNode?.y ?? 140) + (existing.length % 4) * 70,
      width: 320,
      height: 320,
      meta: {
        generation_id: task.id,
        provider_task_id: task.provider_task_id,
        provider: task.provider,
        state: task.state,
        assets,
        message: task.message,
      },
    })
    .returning();

  if (promptNode && generationNode) {
    await addEdge(projectId, promptNode.id, generationNode.id, "生成");
  }

  if (generationNode) {
    const urls = assets.map((asset) => asset.url).filter((url): url is string => Boolean(url));
    const taskState = String(task.state ?? "");
    const failed = taskState === "failed" || taskState === "error" || taskState === "expired";
    const succeeded = taskState === "succeeded" || taskState === "success";
    const canceled = taskState === "canceled";
    const stepStatus = failed ? "failed" : succeeded ? "succeeded" : canceled ? "skipped" : "waiting_async";
    const errorMessage = String(task.message ?? "");
    const trace = new CanvasTrace(userId, projectId);
    await trace.start({ nodeIds: [generationNode.id] });
    const stepId = await trace.stepStart(generationNode, `${generationNode.id}:0:0`, {
      source: "quick_generate",
      generation_id: task.id,
    });
    await trace.stepFinish(stepId, {
      status: stepStatus,
      aiTaskId: task.id,
      prompt: input.prompt,
      output: urls.length ? { images: urls } : {},
      error: failed || canceled ? errorMessage : "",
    });
    await trace.finish({
      status: failed ? "failed" : succeeded || canceled ? "succeeded" : "running",
      output: { node_id: generationNode.id, ai_task_id: task.id },
      error: failed ? errorMessage : "",
    });
  }

  await touchProject(projectId);

  return {
    project: await getImageProject(userId, projectId),
    generation_task: task,
    generation_node_id: generationNode?.id ?? null,
  };
}
