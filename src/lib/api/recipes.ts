import type { WorkflowRecipe } from "@/lib/workflow-recipes";

import { localRequest } from "./client";

/** 从配方注册表读取已启用的画布配方。 */
export async function frontRecipes(): Promise<WorkflowRecipe[]> {
  const data = await localRequest<{ items: WorkflowRecipe[] }>("/api/front/recipes");
  return Array.isArray(data.items) ? data.items : [];
}
