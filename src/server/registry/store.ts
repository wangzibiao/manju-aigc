import { and, asc, eq } from "drizzle-orm";

import {
  CAPABILITY_KINDS,
  type CapabilityKind,
  type CapabilityManifest,
  type CapabilityRegistryItem,
} from "@/lib/capability-manifest";
import { WORKFLOW_RECIPES } from "@/lib/workflow-recipes";
import { loadFrontToolMethodAliases, resolveFrontToolMethodKey } from "@/server/billing-points";
import { recordAudit } from "@/server/audit";
import { db } from "@/server/db";
import { apiMethods, siteSettings, workflowRecipes } from "@/server/db/schema";
import { BUILTIN_MANIFESTS, getBuiltinManifest } from "@/server/registry/manifests";

const DISABLED_KEY = "registry.disabled";
const CACHE_TTL_MS = 10_000;

const KIND_ORDER: Record<CapabilityKind, number> = {
  operation: 0,
  compose_mode: 1,
  canvas_recipe: 2,
};

type RegistryCache = { at: number; items: CapabilityRegistryItem[] };
let cache: RegistryCache | null = null;

export function invalidateCapabilityRegistry(): void {
  cache = null;
}

function isKind(value: string): value is CapabilityKind {
  return (CAPABILITY_KINDS as readonly string[]).includes(value);
}

function parseDisabled(value: string | undefined): Set<string> {
  if (!value) return new Set();
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === "string"));
  } catch {
    return new Set();
  }
}

async function readDisabledSet(): Promise<Set<string>> {
  const [row] = await db
    .select({ value: siteSettings.value })
    .from(siteSettings)
    .where(eq(siteSettings.key, DISABLED_KEY))
    .limit(1);
  return parseDisabled(row?.value);
}

async function readPointsMap(): Promise<Map<string, number>> {
  try {
    const rows = await db
      .select({ key: apiMethods.key, point: apiMethods.point })
      .from(apiMethods)
      .where(eq(apiMethods.status, 1))
      .orderBy(asc(apiMethods.id));
    const map = new Map<string, number>();
    for (const row of rows) map.set(row.key.trim().toLowerCase(), Math.max(0, row.point));
    return map;
  } catch {
    return new Map();
  }
}

async function readCanvasRecipes(): Promise<
  { slug: string; title: string; summary: string; prompt: string; enabled: boolean; updateTime: string | null }[]
> {
  try {
    const rows = await db
      .select()
      .from(workflowRecipes)
      .orderBy(asc(workflowRecipes.sort), asc(workflowRecipes.id));
    return rows.map((row) => ({
      slug: row.slug,
      title: row.title,
      summary: row.summary,
      prompt: row.prompt,
      enabled: row.enabled,
      updateTime: row.updateTime.toISOString(),
    }));
  } catch {
    return WORKFLOW_RECIPES.map((recipe) => ({
      slug: recipe.id,
      title: recipe.title,
      summary: recipe.summary,
      prompt: recipe.prompt,
      enabled: true,
      updateTime: null,
    }));
  }
}

function toBuiltinItem(
  manifest: CapabilityManifest,
  disabled: Set<string>,
  pointsMap: Map<string, number>,
  aliases: Record<string, string>,
): CapabilityRegistryItem {
  const pricing = manifest.pricing;
  const pricingTool = pricing.mode === "points" ? resolveFrontToolMethodKey(pricing.tool, aliases) : "";
  const configured = pricing.mode === "points" ? pointsMap.get(pricingTool) : undefined;
  const points = pricing.mode === "points" ? (configured ?? pricing.defaultPoints) : null;
  return {
    kind: manifest.kind,
    id: manifest.id,
    version: manifest.version,
    name: manifest.name,
    category: manifest.category,
    description: manifest.description,
    executor: manifest.executor.kind === "builtin" ? manifest.executor.handler : `recipe:${manifest.executor.recipeSlug}`,
    model: manifest.model ? `${manifest.model.capability} · ${manifest.model.scene}` : "-",
    prompt: manifest.prompt,
    enabled: !disabled.has(`${manifest.kind}:${manifest.id}`),
    points,
    defaultPoints: pricing.mode === "points" ? pricing.defaultPoints : null,
    pointsSource: pricing.mode === "points" ? (configured === undefined ? "default" : "billing") : "by_node",
    updateTime: null,
  };
}

async function buildRegistry(): Promise<CapabilityRegistryItem[]> {
  const [disabled, pointsMap, recipes, aliases] = await Promise.all([
    readDisabledSet(),
    readPointsMap(),
    readCanvasRecipes(),
    loadFrontToolMethodAliases(),
  ]);

  const items: CapabilityRegistryItem[] = BUILTIN_MANIFESTS.map((manifest) =>
    toBuiltinItem(manifest, disabled, pointsMap, aliases),
  );
  for (const recipe of recipes) {
    items.push({
      kind: "canvas_recipe",
      id: recipe.slug,
      version: "workflow",
      name: recipe.title,
      category: "canvas",
      description: recipe.summary,
      executor: `recipe:${recipe.slug}`,
      model: "-",
      prompt: recipe.prompt,
      enabled: recipe.enabled,
      points: null,
      defaultPoints: null,
      pointsSource: "by_node",
      updateTime: recipe.updateTime,
    });
  }

  return items.sort(
    (a, b) =>
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      a.category.localeCompare(b.category) ||
      a.name.localeCompare(b.name, "zh-CN"),
  );
}

export async function listCapabilityRegistry(): Promise<CapabilityRegistryItem[]> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.items;
  const items = await buildRegistry();
  cache = { at: Date.now(), items };
  return items;
}

export async function getCapabilityRegistryItem(
  kind: CapabilityKind,
  id: string,
): Promise<CapabilityRegistryItem | null> {
  const items = await listCapabilityRegistry();
  return items.find((item) => item.kind === kind && item.id === id) ?? null;
}

/** 已登记的能力被停用时拒绝调用；未登记的旧标识保持原行为。 */
export async function assertCapabilityEnabled(kind: CapabilityKind, id: string): Promise<void> {
  let item: CapabilityRegistryItem | null = null;
  try {
    item = await getCapabilityRegistryItem(kind, id);
  } catch {
    // 注册表读取失败不阻断既有能力，避免台账故障放大为业务不可用。
    return;
  }
  if (item && !item.enabled) {
    throw new Error(`「${item.name}」已停用，请稍后再试或联系管理员`);
  }
}

export async function setCapabilityEnabled(
  adminId: string,
  kind: CapabilityKind,
  id: string,
  enabled: boolean,
): Promise<CapabilityRegistryItem> {
  if (!isKind(kind)) throw new Error("能力类型错误");
  const key = id.trim();
  if (!key) throw new Error("能力标识不能为空");

  if (kind === "canvas_recipe") {
    const [before] = await db
      .select({ enabled: workflowRecipes.enabled })
      .from(workflowRecipes)
      .where(eq(workflowRecipes.slug, key))
      .limit(1);
    if (!before) throw new Error("画布配方不存在");
    const [row] = await db
      .update(workflowRecipes)
      .set({ enabled, updateTime: new Date() })
      .where(eq(workflowRecipes.slug, key))
      .returning();
    if (!row) throw new Error("更新画布配方失败");
    await recordAudit({
      adminId,
      action: "capability.registry.toggle",
      targetType: "workflow_recipe",
      targetId: key,
      before: { enabled: before.enabled },
      after: { enabled },
    });
  } else {
    if (!getBuiltinManifest(kind, key)) throw new Error("能力未登记");
    const disabled = await readDisabledSet();
    const token = `${kind}:${key}`;
    const before = !disabled.has(token);
    if (enabled) disabled.delete(token);
    else disabled.add(token);
    const value = JSON.stringify(Array.from(disabled).sort());
    await db
      .insert(siteSettings)
      .values({ key: DISABLED_KEY, value, updateTime: new Date() })
      .onConflictDoUpdate({ target: siteSettings.key, set: { value, updateTime: new Date() } });
    await recordAudit({
      adminId,
      action: "capability.registry.toggle",
      targetType: kind,
      targetId: key,
      before: { enabled: before },
      after: { enabled },
    });
  }

  invalidateCapabilityRegistry();
  const item = await getCapabilityRegistryItem(kind, key);
  if (!item) throw new Error("能力未登记");
  return item;
}

/** 按 manifest 声明的计费工具改价，写入 api_methods 的接口方法单价。 */
export async function setCapabilityPoints(
  adminId: string,
  kind: CapabilityKind,
  id: string,
  points: number,
): Promise<CapabilityRegistryItem> {
  if (!isKind(kind)) throw new Error("能力类型错误");
  const manifest = getBuiltinManifest(kind, id.trim());
  if (!manifest || manifest.pricing.mode !== "points") {
    throw new Error("该能力不支持按次改价");
  }
  const amount = Math.round(points);
  if (!Number.isFinite(amount) || amount < 0) throw new Error("点数必须是非负整数");

  const aliases = await loadFrontToolMethodAliases();
  const methodKey = resolveFrontToolMethodKey(manifest.pricing.tool, aliases);
  const [existing] = await db
    .select({ id: apiMethods.id, point: apiMethods.point })
    .from(apiMethods)
    .where(and(eq(apiMethods.key, methodKey), eq(apiMethods.status, 1)))
    .limit(1);
  if (!existing) throw new Error(`接口方法 ${methodKey} 未启用，无法改价`);

  await db
    .update(apiMethods)
    .set({ point: amount, updateTime: new Date() })
    .where(eq(apiMethods.id, existing.id));
  await recordAudit({
    adminId,
    action: "capability.registry.points",
    targetType: "api_method",
    targetId: String(existing.id),
    before: { key: methodKey, point: existing.point },
    after: { key: methodKey, point: amount },
  });

  invalidateCapabilityRegistry();
  const item = await getCapabilityRegistryItem(kind, id.trim());
  if (!item) throw new Error("能力未登记");
  return item;
}
