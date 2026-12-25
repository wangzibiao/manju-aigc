import { and, desc, eq, inArray } from "drizzle-orm";

import { db } from "@/server/db";
import { scenarioVersions, scenarios, skills } from "@/server/db/schema";

import { stepsConfigOf, type ScenarioVersionRow } from "./store";

export type CatalogFieldKind = "text" | "image" | "video" | "audio";

export type CatalogField = {
  name: string;
  label: string;
  kind: CatalogFieldKind;
  required: boolean;
  defaultValue: unknown;
};

export type CatalogStep = {
  stepKey: string;
  skillSlug: string;
  /** 面向用户展示的中文步骤名，缺失时回退为「步骤 N」。 */
  label: string;
};

export type CatalogScenario = {
  slug: string;
  title: string;
  subtitle: string;
  category: string;
  coverUrl: string;
  navGroup: string;
  memberLevelMin: number;
  maxPoints: number;
  inputFields: CatalogField[];
  steps: CatalogStep[];
};

const FIELD_LABELS: Record<string, string> = {
  imageUrl: "商品图片",
  productName: "商品名称",
  image_analysis: "图片分析",
  productInfo: "商品信息",
  prompt: "创作要求",
  source: "素材来源（链接或文案）",
  platform: "发布平台（无则填：无）",
  content: "补充说明（无则填：无）",
  settings: "文章设置（类型/平台/篇幅）",
  imageSource: "图片素材",
  audioUrl: "音频链接",
  outfitImage: "服饰图",
  personImage: "真人参考图",
  pose: "人物姿势（无则填：无）",
  angle: "拍摄角度（无则填：无）",
  itemImage: "物品图",
  referenceImage: "参考图",
  productImage: "商品图",
  style: "带货平台或画面风格",
  extraPrompt: "补充要求（无则填：无）",
};

function collectInputPaths(value: unknown, out: Set<string>): void {
  if (typeof value === "string") {
    const match = /^\$input\.([a-zA-Z0-9_.[\]]+)$/.exec(value.trim());
    if (match) out.add(match[1]);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectInputPaths(item, out));
    return;
  }
  if (value && typeof value === "object") {
    Object.values(value as Record<string, unknown>).forEach((item) => collectInputPaths(item, out));
  }
}

function fieldKindOf(path: string): CatalogFieldKind {
  const lower = path.toLowerCase();
  if (lower.includes("audio")) return "audio";
  if (lower.includes("video")) return "video";
  if (/(image|img|photo|cover|picture)/.test(lower)) return "image";
  return "text";
}

function valueAtPath(source: Record<string, unknown>, path: string): unknown {
  let current: unknown = source;
  for (const segment of path.split(".")) {
    if (!current || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function fieldsOf(version: ScenarioVersionRow): CatalogField[] {
  const paths = new Set<string>();
  for (const step of stepsConfigOf(version)) {
    collectInputPaths(step.inputs, paths);
  }
  const defaults =
    version.defaultInputs && typeof version.defaultInputs === "object"
      ? (version.defaultInputs as Record<string, unknown>)
      : {};
  return [...paths].map((path) => ({
    name: path,
    label: FIELD_LABELS[path] ?? path,
    kind: fieldKindOf(path),
    required: true,
    defaultValue: valueAtPath(defaults, path) ?? "",
  }));
}

/**
 * 前台会员等级尚无独立字段，memberLevelMin > 0 的场景暂不下发，
 * 避免把有门槛场景无差别暴露给所有登录用户。
 */
export async function listCatalogScenarios(): Promise<CatalogScenario[]> {
  const rows = await db
    .select({ scenario: scenarios, version: scenarioVersions })
    .from(scenarios)
    .innerJoin(
      scenarioVersions,
      and(
        eq(scenarioVersions.scenarioId, scenarios.id),
        eq(scenarioVersions.version, scenarios.activeVersion),
        eq(scenarioVersions.status, "published"),
      ),
    )
    .where(and(eq(scenarios.status, "published"), eq(scenarios.memberLevelMin, 0)))
    .orderBy(desc(scenarios.sort), desc(scenarios.id));

  const stepLists = rows.map(({ version }) => stepsConfigOf(version));
  const slugs = [...new Set(stepLists.flat().map((step) => step.skillSlug))];
  const skillRows = slugs.length
    ? await db.select({ slug: skills.slug, name: skills.name }).from(skills).where(inArray(skills.slug, slugs))
    : [];
  const skillNames = new Map(skillRows.map((row) => [row.slug, row.name]));

  return rows.map(({ scenario, version }, rowIndex) => ({
    slug: scenario.slug,
    title: scenario.title,
    subtitle: scenario.subtitle,
    category: scenario.category,
    coverUrl: scenario.coverUrl,
    navGroup: scenario.navGroup,
    memberLevelMin: scenario.memberLevelMin,
    maxPoints: version.maxPoints,
    inputFields: fieldsOf(version),
    steps: stepLists[rowIndex]!.map((step, index) => ({
      stepKey: step.stepKey,
      skillSlug: step.skillSlug,
      label: skillNames.get(step.skillSlug)?.trim() || `步骤 ${index + 1}`,
    })),
  }));
}

export async function getCatalogScenario(slugInput: string): Promise<CatalogScenario | null> {
  const slug = slugInput.trim().toLowerCase();
  if (!slug) return null;
  const list = await listCatalogScenarios();
  return list.find((item) => item.slug === slug) ?? null;
}
