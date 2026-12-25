import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { WORKFLOW_RECIPES } from "@/lib/workflow-recipes";
import { db } from "@/server/db";
import { workflowRecipes } from "@/server/db/schema";
import { listRecipes, seedRecipesFromCode } from "@/server/recipes/store";

afterAll(async () => {
  await db
    .update(workflowRecipes)
    .set({ enabled: true })
    .where(eq(workflowRecipes.enabled, false));
});

describe("画布配方注册表", () => {
  it("把代码内置配方幂等写入注册表并可读回", async () => {
    const first = await seedRecipesFromCode();
    const second = await seedRecipesFromCode();
    expect(first.count).toBe(WORKFLOW_RECIPES.length);
    expect(second.count).toBe(WORKFLOW_RECIPES.length);

    const recipes = await listRecipes({ includeDisabled: true });
    expect(recipes.length).toBeGreaterThanOrEqual(WORKFLOW_RECIPES.length);
    for (const source of WORKFLOW_RECIPES) {
      const stored = recipes.find((item) => item.id === source.id);
      expect(stored).toBeTruthy();
      expect(stored?.title).toBe(source.title);
      expect(stored?.nodes.length).toBe(source.nodes.length);
      expect(stored?.edges.length).toBe(source.edges.length);
    }
  });

  it("停用后不出现在前台配方列表", async () => {
    await seedRecipesFromCode();
    await db
      .update(workflowRecipes)
      .set({ enabled: false })
      .where(eq(workflowRecipes.slug, "model_swap"));

    const visible = await listRecipes();
    expect(visible.some((item) => item.id === "model_swap")).toBe(false);

    const all = await listRecipes({ includeDisabled: true });
    expect(all.some((item) => item.id === "model_swap")).toBe(true);

    await db
      .update(workflowRecipes)
      .set({ enabled: true })
      .where(eq(workflowRecipes.slug, "model_swap"));
  });
});
