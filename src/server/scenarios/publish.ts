import { asc, eq } from "drizzle-orm";

import { db } from "@/server/db";
import {
  imageProjectEdges,
  imageProjectNodes,
  imageProjects,
  scenarioVersions,
} from "@/server/db/schema";
import { PlatformError } from "@/server/platform-error";
import {
  createScenario,
  publishScenarioVersion,
  type ScenarioStepConfig,
  type ScenarioVersionRow,
} from "@/server/scenarios/store";

const STEP_KEY_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const SKILL_SLUG_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const RUN_META_KEYS = [
  "output",
  "run_state",
  "run_id",
  "run_step_id",
  "ai_task_id",
  "provider_task_id",
  "error",
  "message",
  "analysis",
];

export type PublishCanvasInput = {
  adminId: string;
  projectId: number;
  slug: string;
  title: string;
  subtitle?: string;
  category?: string;
  coverUrl?: string;
  navGroup?: string;
  sort?: number;
  maxPoints?: number;
};

export type PublishCanvasResult = {
  scenarioId: number;
  scenarioSlug: string;
  versionId: number;
  version: number;
  stepCount: number;
};

type NodeRow = typeof imageProjectNodes.$inferSelect;
type EdgeRow = typeof imageProjectEdges.$inferSelect;

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function sanitizedMeta(meta: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...meta };
  RUN_META_KEYS.forEach((key) => delete copy[key]);
  return copy;
}

function stepOf(node: NodeRow, usedKeys: Set<string>): ScenarioStepConfig | null {
  const meta = asObject(node.meta);
  const rawSlug = typeof meta.skill_slug === "string" ? meta.skill_slug.trim().toLowerCase() : "";
  if (!rawSlug) return null;
  if (!SKILL_SLUG_PATTERN.test(rawSlug)) {
    throw new PlatformError("INVALID_INPUT", `节点「${node.title || node.id}」的 skill_slug 不合法`);
  }
  const skillVersion = Number(meta.skill_version);
  if (!Number.isInteger(skillVersion) || skillVersion <= 0) {
    throw new PlatformError(
      "INVALID_INPUT",
      `节点「${node.title || node.id}」缺少有效的 skill_version`,
    );
  }

  const preferred = typeof meta.step_key === "string" ? meta.step_key.trim() : "";
  let stepKey = STEP_KEY_PATTERN.test(preferred) && !usedKeys.has(preferred)
    ? preferred
    : `node_${node.id}`;
  if (usedKeys.has(stepKey)) stepKey = `${stepKey}_${usedKeys.size + 1}`;
  usedKeys.add(stepKey);

  return {
    stepKey,
    skillSlug: rawSlug,
    skillVersion,
    inputs: asObject(meta.inputs),
    dependsOn: [],
  };
}

function canvasSnapshot(nodes: NodeRow[], edges: EdgeRow[]) {
  return {
    version: 1,
    nodes: nodes.map((node) => ({
      key: String(node.id),
      type: node.type,
      title: node.title,
      content: node.content,
      x: node.x,
      y: node.y,
      width: node.width,
      height: node.height,
      meta: sanitizedMeta(asObject(node.meta)),
    })),
    edges: edges.map((edge) => ({
      source: String(edge.sourceNodeId),
      target: String(edge.targetNodeId),
      source_handle: edge.sourceHandle ?? "",
      label: edge.label,
    })),
  };
}

/**
 * 把画布中的 Skill 节点（meta.skill_slug / meta.skill_version）转成场景草稿。
 * 管理员需在后台发布该草稿后才会进入前台目录。
 */
export async function publishCanvasAsScenario(
  input: PublishCanvasInput,
): Promise<PublishCanvasResult> {
  const projectId = Number(input.projectId);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    throw new PlatformError("INVALID_INPUT", "项目 ID 错误");
  }
  const [project] = await db
    .select()
    .from(imageProjects)
    .where(eq(imageProjects.id, projectId))
    .limit(1);
  if (!project) throw new PlatformError("INVALID_INPUT", "画布项目不存在", 404);

  const nodes = await db
    .select()
    .from(imageProjectNodes)
    .where(eq(imageProjectNodes.projectId, projectId))
    .orderBy(asc(imageProjectNodes.id));
  const edges = await db
    .select()
    .from(imageProjectEdges)
    .where(eq(imageProjectEdges.projectId, projectId))
    .orderBy(asc(imageProjectEdges.id));

  const usedKeys = new Set<string>();
  const steps: ScenarioStepConfig[] = [];
  const nodeToStep = new Map<number, string>();
  for (const node of nodes) {
    const step = stepOf(node, usedKeys);
    if (!step) continue;
    steps.push(step);
    nodeToStep.set(node.id, step.stepKey);
  }
  if (!steps.length) {
    throw new PlatformError(
      "INVALID_INPUT",
      "画布中没有可发布的 Skill 节点（需在节点 meta 配置 skill_slug 与 skill_version）",
      400,
    );
  }

  const byKey = new Map(steps.map((step) => [step.stepKey, step]));
  for (const edge of edges) {
    const sourceKey = nodeToStep.get(edge.sourceNodeId);
    const targetKey = nodeToStep.get(edge.targetNodeId);
    if (!sourceKey || !targetKey || sourceKey === targetKey) continue;
    const target = byKey.get(targetKey);
    if (target && !target.dependsOn.includes(sourceKey)) {
      target.dependsOn.push(sourceKey);
    }
  }

  const created = await createScenario({
    slug: input.slug,
    title: input.title,
    subtitle: input.subtitle,
    category: input.category ?? "画布",
    coverUrl: input.coverUrl,
    navGroup: input.navGroup ?? "canvas",
    sort: input.sort,
    createdBy: input.adminId,
    content: {
      executionMode: "composite_dag",
      stepsConfig: steps,
      uiSchema: {
        canvas: {
          ...canvasSnapshot(nodes, edges),
          sourceProjectId: project.id,
        },
      },
      maxPoints: input.maxPoints ?? 0,
    },
  });

  const [updated] = await db
    .update(scenarioVersions)
    .set({ presentationMode: "canvas", updateTime: new Date() })
    .where(eq(scenarioVersions.id, created.version.id))
    .returning();

  return {
    scenarioId: created.scenario.id,
    scenarioSlug: created.scenario.slug,
    versionId: (updated ?? created.version).id,
    version: created.version.version,
    stepCount: steps.length,
  };
}

/** 管理员审核通过后发布画布场景草稿。 */
export async function approveCanvasScenario(input: {
  adminId: string;
  scenarioId: number;
  version: number;
}): Promise<{ scenarioId: number; version: ScenarioVersionRow }> {
  const published = await publishScenarioVersion(
    input.scenarioId,
    input.version,
    input.adminId,
  );
  return { scenarioId: published.scenario.id, version: published.version };
}
