import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GET as getRegistryRoute, PATCH as patchRegistryRoute } from "@/app/api/admin/capabilities/route";
import { validateManifestList } from "@/lib/capability-manifest";
import { WORKFLOW_RECIPES } from "@/lib/workflow-recipes";
import { loginAdmin } from "@/server/admin-auth";
import { createReverseTask } from "@/server/creations";
import { db } from "@/server/db";
import { apiMethods, auditLogs, siteSettings, workflowRecipes } from "@/server/db/schema";
import { listRecipes, seedRecipesFromCode } from "@/server/recipes/store";
import {
  BUILTIN_MANIFESTS,
  COMPOSE_MANIFESTS,
  OPERATION_MANIFESTS,
} from "@/server/registry/manifests";
import {
  assertCapabilityEnabled,
  getCapabilityRegistryItem,
  invalidateCapabilityRegistry,
  listCapabilityRegistry,
  setCapabilityEnabled,
  setCapabilityPoints,
} from "@/server/registry/store";

import { adminRequest, TestContext } from "./helpers";

const ctx = new TestContext();
const adminId = ctx.name("registry_admin");
const DISABLED_KEY = "registry.disabled";
let originalDisabled: string | undefined;
let recipeSlug = "scene_swap";
let recipeWasEnabled = true;
let copyMethodSnapshot: { id: number; point: number; updateTime: Date } | null = null;

beforeAll(async () => {
  const [setting] = await db
    .select({ value: siteSettings.value })
    .from(siteSettings)
    .where(eq(siteSettings.key, DISABLED_KEY))
    .limit(1);
  originalDisabled = setting?.value;

  await seedRecipesFromCode();
  const [recipe] = await db
    .select()
    .from(workflowRecipes)
    .where(eq(workflowRecipes.slug, recipeSlug))
    .limit(1);
  if (recipe) {
    recipeWasEnabled = recipe.enabled;
  } else {
    recipeSlug = WORKFLOW_RECIPES[0]!.id;
    recipeWasEnabled = true;
  }

  const [copyMethod] = await db
    .select({ id: apiMethods.id, point: apiMethods.point, updateTime: apiMethods.updateTime })
    .from(apiMethods)
    .where(eq(apiMethods.key, "copy_generate"))
    .limit(1);
  copyMethodSnapshot = copyMethod ?? null;
  invalidateCapabilityRegistry();
});

afterAll(async () => {
  if (originalDisabled === undefined) {
    await db.delete(siteSettings).where(eq(siteSettings.key, DISABLED_KEY));
  } else {
    await db
      .insert(siteSettings)
      .values({ key: DISABLED_KEY, value: originalDisabled, updateTime: new Date() })
      .onConflictDoUpdate({
        target: siteSettings.key,
        set: { value: originalDisabled, updateTime: new Date() },
      });
  }
  await db
    .update(workflowRecipes)
    .set({ enabled: recipeWasEnabled })
    .where(eq(workflowRecipes.slug, recipeSlug));
  if (copyMethodSnapshot) {
    await db
      .update(apiMethods)
      .set({ point: copyMethodSnapshot.point, updateTime: copyMethodSnapshot.updateTime })
      .where(eq(apiMethods.id, copyMethodSnapshot.id));
  }
  await db.delete(auditLogs).where(eq(auditLogs.adminId, adminId));
  invalidateCapabilityRegistry();
  await ctx.cleanup();
});

describe("能力与配方注册表", () => {
  it("登记 11 种 operation、3 种合成模式与画布配方", async () => {
    expect(OPERATION_MANIFESTS).toHaveLength(11);
    expect(COMPOSE_MANIFESTS).toHaveLength(3);
    expect(BUILTIN_MANIFESTS).toHaveLength(14);
    for (const manifest of BUILTIN_MANIFESTS) {
      expect(manifest.prompt.trim().length).toBeGreaterThan(0);
      expect(manifest.version).toBeTruthy();
    }

    const items = await listCapabilityRegistry();
    const builtin = items.filter((item) => item.kind !== "canvas_recipe");
    expect(builtin).toHaveLength(14);
    for (const manifest of BUILTIN_MANIFESTS) {
      const item = items.find((entry) => entry.kind === manifest.kind && entry.id === manifest.id);
      expect(item, `${manifest.kind}:${manifest.id}`).toBeTruthy();
      expect(item?.prompt).toBe(manifest.prompt);
    }

    const recipes = items.filter((item) => item.kind === "canvas_recipe");
    expect(recipes.length).toBeGreaterThanOrEqual(WORKFLOW_RECIPES.length);
    for (const recipe of WORKFLOW_RECIPES) {
      expect(recipes.some((item) => item.id === recipe.id), recipe.id).toBe(true);
    }
    for (const recipe of recipes) {
      expect(recipe.pointsSource).toBe("by_node");
      expect(recipe.enabled).toBeTypeOf("boolean");
    }
  }, 60_000);

  it("manifest schema 拒绝重复或非法登记", () => {
    expect(() => validateManifestList([OPERATION_MANIFESTS[0], OPERATION_MANIFESTS[0]])).toThrow(
      /重复注册/,
    );
    expect(() =>
      validateManifestList([{ ...OPERATION_MANIFESTS[0], id: "Bad ID" }]),
    ).toThrow(/id 非法/);
    expect(() =>
      validateManifestList([{ ...OPERATION_MANIFESTS[0], kind: "unknown" }]),
    ).toThrow(/kind 非法/);
  });

  it("停用 operation 后拒绝调用，恢复后放行", async () => {
    const user = await ctx.createUser("registry");
    const disabled = await setCapabilityEnabled(adminId, "operation", "rewrite", false);
    expect(disabled.enabled).toBe(false);

    await expect(assertCapabilityEnabled("operation", "rewrite")).rejects.toThrow(/已停用/);
    await expect(
      createReverseTask(user.id, {
        operation: "rewrite",
        sourceType: "text",
        sourceUrl: "测试文案",
      }),
    ).rejects.toThrow(/已停用/);

    const restored = await setCapabilityEnabled(adminId, "operation", "rewrite", true);
    expect(restored.enabled).toBe(true);
    await expect(assertCapabilityEnabled("operation", "rewrite")).resolves.toBeUndefined();
  }, 60_000);

  it("改价写入接口方法并回读", async () => {
    const item = await setCapabilityPoints(adminId, "operation", "rewrite", 9);
    expect(item.points).toBe(9);
    expect(item.pointsSource).toBe("billing");

    const [row] = await db
      .select()
      .from(apiMethods)
      .where(eq(apiMethods.key, "copy_generate"))
      .limit(1);
    expect(row?.point).toBe(9);

    const auditRows = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.adminId, adminId));
    expect(
      auditRows.some(
        (entry) =>
          entry.action === "capability.registry.points" &&
          entry.targetId === (copyMethodSnapshot ? String(copyMethodSnapshot.id) : ""),
      ),
    ).toBe(true);
  }, 60_000);

  it("后台接口按权限启停，缺 trade:config 不能改价", async () => {
    const editor = await ctx.createAdmin("editor");
    const { token } = await loginAdmin({ username: editor.username, password: editor.password });

    const listResponse = await getRegistryRoute(adminRequest("/api/admin/capabilities", token));
    expect(listResponse.status).toBe(200);
    const listBody = (await listResponse.json()) as { data: { items: unknown[] } };
    expect(listBody.data.items.length).toBeGreaterThanOrEqual(14);

    const offResponse = await patchRegistryRoute(
      adminRequest("/api/admin/capabilities", token, {
        method: "PATCH",
        body: { kind: "operation", id: "rewrite", enabled: false },
      }),
    );
    expect(offResponse.status).toBe(200);
    const offBody = (await offResponse.json()) as { data: { enabled: boolean } };
    expect(offBody.data.enabled).toBe(false);

    const onResponse = await patchRegistryRoute(
      adminRequest("/api/admin/capabilities", token, {
        method: "PATCH",
        body: { kind: "operation", id: "rewrite", enabled: true },
      }),
    );
    expect(onResponse.status).toBe(200);

    const priceResponse = await patchRegistryRoute(
      adminRequest("/api/admin/capabilities", token, {
        method: "PATCH",
        body: { kind: "operation", id: "rewrite", points: 5 },
      }),
    );
    expect(priceResponse.status).toBe(403);
  }, 60_000);

  it("画布配方可从注册表停用并同步前台列表", async () => {
    const disabled = await setCapabilityEnabled(adminId, "canvas_recipe", recipeSlug, false);
    expect(disabled.enabled).toBe(false);
    const visible = await listRecipes();
    expect(visible.some((recipe) => recipe.id === recipeSlug)).toBe(false);

    const restored = await setCapabilityEnabled(adminId, "canvas_recipe", recipeSlug, true);
    expect(restored.enabled).toBe(true);
    const next = await getCapabilityRegistryItem("canvas_recipe", recipeSlug);
    expect(next?.enabled).toBe(true);
  }, 60_000);
});
