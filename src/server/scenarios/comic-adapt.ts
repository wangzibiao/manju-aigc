import { PlatformError } from "@/server/platform-error";
import {
  createScenario,
  getActiveScenarioBySlug,
  getScenarioBySlug,
  publishScenarioVersion,
} from "@/server/scenarios/store";
import {
  createSkill,
  getActiveSkillVersion,
  getSkillBySlug,
  publishSkillVersion,
  type SkillVersionContent,
  type SkillVersionRow,
} from "@/server/skills/versioning";

export const COMIC_ADAPT_SCENARIO_SLUG = "comic_adapt";

type SeedInput = {
  adminId: string;
  suffix?: string;
};

export type ComicAdaptSeed = {
  scriptSkillId: number;
  scriptSkillSlug: string;
  scriptVersion: number;
  scenarioId: number;
  scenarioSlug: string;
  scenarioVersion: number;
};

function slugOf(base: string, suffix?: string): string {
  const clean = (suffix ?? "").toLowerCase().replace(/[^a-z0-9_]/g, "");
  return clean ? `${base}_${clean}`.slice(0, 64) : base;
}

const COMIC_ADAPT_OUTPUT_SCHEMA =
  "输出 JSON 字段：title（改编后的剧情标题）、summary（一句话剧情概述）、selling_points（产品卖点数组，3-5 条）、opening（开场：冲突引入，含画面与台词）、middle（中段：产品介入解决冲突，含演示过程）、ending（结尾：结果对比与行动号召）、scenes（分镜数组，每项含 index 序号、visual 画面、narration 口播、product_beat 产品露出方式）、video_prompt（可直接用于视频生成的完整提示词）。";

export function comicAdaptSkillContent(): SkillVersionContent {
  return {
    executorType: "atomic",
    inputSchema: {
      type: "object",
      required: ["templateTitle", "baseScript", "productInfo", "productFile"],
      properties: {
        templateTitle: { type: "string", minLength: 1 },
        baseScript: { type: "string" },
        productInfo: { type: "string", minLength: 1 },
        productFile: { type: "string" },
      },
    },
    outputSchema: {
      type: "object",
      required: [
        "title",
        "summary",
        "selling_points",
        "opening",
        "middle",
        "ending",
        "scenes",
        "video_prompt",
      ],
      properties: {
        title: { type: "string", minLength: 1 },
        summary: { type: "string" },
        selling_points: { type: "array", minItems: 1, items: { type: "string" } },
        opening: { type: "string", minLength: 1 },
        middle: { type: "string", minLength: 1 },
        ending: { type: "string", minLength: 1 },
        scenes: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            required: ["index", "visual", "narration", "product_beat"],
            properties: {
              index: { type: "integer" },
              visual: { type: "string" },
              narration: { type: "string" },
              product_beat: { type: "string" },
            },
          },
        },
        video_prompt: { type: "string", minLength: 1 },
      },
    },
    systemPrompt:
      "你是资深漫剧带货编剧，擅长保留原剧冲突结构并自然植入产品。只输出 JSON，不要输出 Markdown 代码块或解释。",
    userPromptTemplate: [
      "漫剧模板标题：{{templateTitle}}",
      "原剧剧本：",
      "{{baseScript}}",
      "产品信息：{{productInfo}}",
      "商品素材：{{productFile}}",
      "创作要求：保留原剧的冲突与人设，把产品作为解决冲突的关键道具自然植入；分镜控制在 3-6 个，每镜都要有画面、口播和产品露出；结尾给出明确行动号召。",
      COMIC_ADAPT_OUTPUT_SCHEMA,
    ].join("\n"),
    capabilityBindings: { copy: { scene: "copy_generate" } },
  };
}

async function ensureSkill(
  slug: string,
  name: string,
  content: SkillVersionContent,
  adminId: string,
): Promise<{ id: number; version: SkillVersionRow }> {
  const existing = await getSkillBySlug(slug);
  if (existing) {
    const active = await getActiveSkillVersion(existing.id);
    if (!active) {
      throw new PlatformError(
        "VERSION_STATE_INVALID",
        `Skill ${slug} 已存在但没有已发布版本`,
        409,
      );
    }
    return { id: existing.id, version: active.version };
  }
  const created = await createSkill({ slug, name, category: "漫剧", createdBy: adminId, content });
  const published = await publishSkillVersion(created.skill.id, 1, adminId);
  return { id: created.skill.id, version: published.version };
}

/** 幂等准备漫剧带货改编的单步 copy 场景。 */
export async function ensureComicAdaptScenario(input: SeedInput): Promise<ComicAdaptSeed> {
  const scriptSlug = slugOf("comic_adapt_script", input.suffix);
  const scenarioSlug = slugOf(COMIC_ADAPT_SCENARIO_SLUG, input.suffix);

  const script = await ensureSkill(
    scriptSlug,
    "漫剧带货改编",
    comicAdaptSkillContent(),
    input.adminId,
  );

  let scenarioId = 0;
  let scenarioVersion = 0;
  const existingScenario = await getScenarioBySlug(scenarioSlug);
  if (existingScenario) {
    const active = await getActiveScenarioBySlug(scenarioSlug);
    if (!active) {
      throw new PlatformError(
        "VERSION_STATE_INVALID",
        `场景 ${scenarioSlug} 已存在但没有已发布版本`,
        409,
      );
    }
    scenarioId = existingScenario.id;
    scenarioVersion = active.version.version;
  } else {
    const created = await createScenario({
      slug: scenarioSlug,
      title: "漫剧带货改编",
      subtitle: "基于漫剧模板与产品信息改编真实剧情、分镜与视频提示词",
      category: "漫剧",
      createdBy: input.adminId,
      content: {
        executionMode: "sequence",
        stepsConfig: [
          {
            stepKey: "adapt",
            skillSlug: scriptSlug,
            skillVersion: script.version.version,
            inputs: {
              templateTitle: "$input.templateTitle",
              baseScript: "$input.baseScript",
              productInfo: "$input.productInfo",
              productFile: "$input.productFile",
            },
          },
        ],
      },
    });
    const published = await publishScenarioVersion(created.scenario.id, 1, input.adminId);
    scenarioId = created.scenario.id;
    scenarioVersion = published.version.version;
  }

  return {
    scriptSkillId: script.id,
    scriptSkillSlug: scriptSlug,
    scriptVersion: script.version.version,
    scenarioId,
    scenarioSlug,
    scenarioVersion,
  };
}
