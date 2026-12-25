import { asc, eq } from "drizzle-orm";

import { WORKFLOW_RECIPES, type WorkflowRecipe } from "@/lib/workflow-recipes";
import { db } from "@/server/db";
import { workflowRecipes } from "@/server/db/schema";

function toRecipe(row: typeof workflowRecipes.$inferSelect): WorkflowRecipe {
  const note = row.note.trim();
  return {
    id: row.slug,
    title: row.title,
    summary: row.summary,
    prompt: row.prompt,
    keywords: Array.isArray(row.keywords)
      ? row.keywords.filter((item): item is string => typeof item === "string")
      : [],
    ...(note ? { note } : {}),
    nodes: (Array.isArray(row.nodes) ? row.nodes : []) as WorkflowRecipe["nodes"],
    edges: (Array.isArray(row.edges) ? row.edges : []) as WorkflowRecipe["edges"],
  };
}

export async function listRecipes(options: { includeDisabled?: boolean } = {}): Promise<
  WorkflowRecipe[]
> {
  const rows = await db
    .select()
    .from(workflowRecipes)
    .where(options.includeDisabled ? undefined : eq(workflowRecipes.enabled, true))
    .orderBy(asc(workflowRecipes.sort), asc(workflowRecipes.id));
  return rows.map(toRecipe);
}

export async function getRecipe(slug: string): Promise<WorkflowRecipe | null> {
  const key = slug.trim().toLowerCase();
  if (!key) return null;
  const [row] = await db
    .select()
    .from(workflowRecipes)
    .where(eq(workflowRecipes.slug, key))
    .limit(1);
  return row ? toRecipe(row) : null;
}

/**
 * 把代码内置的 6 条配方写入注册表（按 slug 幂等 upsert）。
 * 已存在记录保留 enabled 开关，只更新内容与排序。
 */
export async function seedRecipesFromCode(): Promise<{ count: number }> {
  const now = new Date();
  for (let index = 0; index < WORKFLOW_RECIPES.length; index += 1) {
    const recipe = WORKFLOW_RECIPES[index]!;
    await db
      .insert(workflowRecipes)
      .values({
        slug: recipe.id,
        title: recipe.title,
        summary: recipe.summary,
        prompt: recipe.prompt,
        note: recipe.note ?? "",
        keywords: recipe.keywords,
        nodes: recipe.nodes,
        edges: recipe.edges,
        sort: index,
        updateTime: now,
      })
      .onConflictDoUpdate({
        target: workflowRecipes.slug,
        set: {
          title: recipe.title,
          summary: recipe.summary,
          prompt: recipe.prompt,
          note: recipe.note ?? "",
          keywords: recipe.keywords,
          nodes: recipe.nodes,
          edges: recipe.edges,
          sort: index,
          updateTime: now,
        },
      });
  }
  return { count: WORKFLOW_RECIPES.length };
}

export type { WorkflowRecipe };
