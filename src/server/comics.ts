import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";

import { db } from "@/server/db";
import { comicCases, comicCategories, comicProjects } from "@/server/db/schema";
import {
  createGeneration,
  legacyScenarioOperationEnabled,
} from "@/server/creations";
import { driveRun } from "@/server/runs/drive";
import { COMIC_ADAPT_SCENARIO_SLUG } from "@/server/scenarios/comic-adapt";
import { createScenarioRun } from "@/server/scenarios/run";
import { getActiveScenarioBySlug } from "@/server/scenarios/store";

export async function listComicCategories() {
  const rows = await db
    .select({
      id: comicCategories.id,
      name: comicCategories.name,
      description: comicCategories.description,
      coverUrl: comicCategories.coverUrl,
      sort: comicCategories.sort,
    })
    .from(comicCategories)
    .where(and(eq(comicCategories.status, 1), eq(comicCategories.base, "comic-commerce")))
    .orderBy(asc(comicCategories.sort), asc(comicCategories.id));

  const counts = rows.length
    ? await db
        .select({ categoryId: comicProjects.categoryId, total: sql<number>`count(*)::int` })
        .from(comicProjects)
        .where(
          and(
            eq(comicProjects.status, 1),
            inArray(
              comicProjects.categoryId,
              rows.map((row) => row.id),
            ),
          ),
        )
        .groupBy(comicProjects.categoryId)
    : [];
  const countByCategory = new Map(counts.map((row) => [row.categoryId, Number(row.total)]));

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    cover_url: row.coverUrl,
    project_count: countByCategory.get(row.id) ?? 0,
    sort: row.sort,
  }));
}

export async function listComicProjects(categoryId: number) {
  const rows = await db
    .select()
    .from(comicProjects)
    .where(and(eq(comicProjects.categoryId, categoryId), eq(comicProjects.status, 1)))
    .orderBy(asc(comicProjects.sort), asc(comicProjects.id));

  return rows.map((row) => ({
    id: row.id,
    category_id: row.categoryId,
    title: row.title,
    subtitle: row.subtitle,
    cover_url: row.coverUrl,
    base_script: row.baseScript,
  }));
}

export async function listComicShowcaseProjects() {
  return db
    .select({
      id: comicProjects.id,
      title: comicProjects.title,
      subtitle: comicProjects.subtitle,
      coverUrl: comicProjects.coverUrl,
      baseScript: comicProjects.baseScript,
      sort: comicProjects.sort,
      categoryName: comicCategories.name,
    })
    .from(comicProjects)
    .innerJoin(comicCategories, eq(comicProjects.categoryId, comicCategories.id))
    .where(and(eq(comicProjects.status, 1), eq(comicCategories.base, "comic-commerce")))
    .orderBy(asc(comicProjects.sort), asc(comicProjects.id));
}

export async function getComicProject(id: number) {
  const rows = await db.select().from(comicProjects).where(eq(comicProjects.id, id)).limit(1);
  const project = rows[0];
  if (!project) throw new Error("漫剧项目不存在");

  const cases = await db
    .select()
    .from(comicCases)
    .where(eq(comicCases.projectId, id))
    .orderBy(asc(comicCases.sort), desc(comicCases.id));

  return {
    id: project.id,
    category_id: project.categoryId,
    title: project.title,
    subtitle: project.subtitle,
    cover_url: project.coverUrl,
    base_script: project.baseScript,
    cases: cases.map((row) => ({
      id: row.id,
      project_id: row.projectId,
      title: row.title,
      type: row.type as "image" | "video",
      media_url: row.mediaUrl,
      cover_url: row.coverUrl,
    })),
  };
}

export type ComicAdaptationResult = {
  prompt: string;
  product_profile: Record<string, unknown>;
  adapted_story: Record<string, unknown>;
  validation: { passed: boolean; message: string };
  project: { id: number; title: string };
  product_info: string;
  product_file_url: string;
  provider: string;
  run_id?: number;
  adapt_cost?: number;
  cost: number;
};

export async function adaptComicProject(input: {
  userId: number;
  projectId: number;
  productInfo: string;
  fileName?: string;
  fileUrl?: string;
}): Promise<ComicAdaptationResult> {
  const project = await getComicProject(input.projectId);
  if (legacyScenarioOperationEnabled("comic")) {
    const viaScenario = await adaptComicViaScenario(input, project);
    if (viaScenario) return viaScenario;
  }
  return adaptComicPlaceholder({ ...input, projectTitle: project.title });
}

/**
 * 真实改编：经 `comic_adapt` 场景调用 copy_generate 生成剧情、分镜与视频提示词，
 * 运行与扣点记入 Run/Step；场景未发布时返回 null 沿用旧占位结果。
 */
async function adaptComicViaScenario(
  input: {
    userId: number;
    projectId: number;
    productInfo: string;
    fileName?: string;
    fileUrl?: string;
  },
  project: Awaited<ReturnType<typeof getComicProject>>,
) {
  const active = await getActiveScenarioBySlug(COMIC_ADAPT_SCENARIO_SLUG);
  if (!active) return null;

  const product = input.productInfo.trim() || input.fileName || "产品信息";
  const fileLabel = input.fileUrl || input.fileName || "";

  const created = await createScenarioRun({
    userId: input.userId,
    scenarioSlug: active.scenario.slug,
    inputs: {
      templateTitle: project.title,
      baseScript: project.base_script,
      productInfo: product,
      productFile: fileLabel,
    },
  });
  const summary = await driveRun(input.userId, created.run.id);
  if (summary.status !== "succeeded") {
    throw new Error(summary.error || "漫剧改编失败");
  }

  const data =
    summary.output && typeof summary.output === "object" && !Array.isArray(summary.output)
      ? (summary.output as Record<string, unknown>)
      : {};
  const scenes = Array.isArray(data.scenes) ? data.scenes : [];
  const sellingPoints = Array.isArray(data.selling_points)
    ? data.selling_points.filter((item): item is string => typeof item === "string")
    : [];
  const prompt = typeof data.video_prompt === "string" ? data.video_prompt.trim() : "";

  return {
    prompt,
    product_profile: {
      产品信息: product,
      素材文件: fileLabel,
      卖点: sellingPoints.join("；"),
    },
    adapted_story: {
      标题: typeof data.title === "string" ? data.title : project.title,
      简介: typeof data.summary === "string" ? data.summary : "",
      开头: typeof data.opening === "string" ? data.opening : "",
      中段: typeof data.middle === "string" ? data.middle : "",
      结尾: typeof data.ending === "string" ? data.ending : "",
      scenes,
    },
    validation: {
      passed: Boolean(prompt) && scenes.length > 0,
      message: `已生成 ${scenes.length} 个分镜`,
    },
    project: { id: project.id, title: project.title },
    product_info: product,
    product_file_url: input.fileUrl ?? "",
    provider: "skill",
    run_id: created.run.id,
    adapt_cost: summary.actualPoints,
    cost: summary.actualPoints,
  };
}

function adaptComicPlaceholder(input: {
  projectId: number;
  productInfo: string;
  fileName?: string;
  fileUrl?: string;
  projectTitle?: string;
}) {
  const product = input.productInfo.trim() || input.fileName || "产品信息";
  const title = input.projectTitle ?? "";

  return {
    prompt: [
      `请基于漫剧模板《${title}》改编带货剧情。`,
      `产品信息：${product}`,
      "要求：保留原剧冲突结构，自然植入产品卖点，结尾给出明确行动号召。",
      "",
      "> 当前为本地占位改编结果，接入模型后会输出真实剧情。",
    ].join("\n"),
    product_profile: {
      产品信息: product,
      素材文件: input.fileUrl || input.fileName || "",
      卖点: "待补充",
    },
    adapted_story: {
      开头: "冲突引入，抛出痛点",
      中段: "产品介入，演示解决过程",
      结尾: "结果对比与行动号召",
    },
    validation: { passed: true, message: "本地占位校验通过" },
    project: { id: input.projectId, title },
    product_info: product,
    product_file_url: input.fileUrl ?? "",
    provider: "local",
    cost: 0,
  };
}

export async function submitComicProject(
  userId: number,
  projectId: number,
  input: { prompt: string; productInfo: string; productFileUrl: string },
) {
  const project = await getComicProject(projectId);
  return createGeneration(userId, {
    type: "video",
    prompt: input.prompt || `基于《${project.title}》生成带货漫剧视频`,
    referenceUrls: [input.productFileUrl].filter(Boolean),
    options: {
      comic_project_id: projectId,
      product_info: input.productInfo,
      title: project.title,
    },
  });
}
