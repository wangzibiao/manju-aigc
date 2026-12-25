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

export const LEGACY_SEEDING_ARTICLE_SCENARIO_SLUG = "legacy_seeding_article";

type SeedInput = {
  adminId: string;
  suffix?: string;
};

export type LegacySeedingArticleSeed = {
  copySkillId: number;
  copySkillSlug: string;
  copyVersion: number;
  scenarioId: number;
  scenarioSlug: string;
  scenarioVersion: number;
};

function slugOf(base: string, suffix?: string): string {
  const clean = (suffix ?? "").toLowerCase().replace(/[^a-z0-9_]/g, "");
  return clean ? `${base}_${clean}`.slice(0, 64) : base;
}

/** 与 creations.ts 的 SEEDING_SCHEMA 保持一致。 */
export const SEEDING_OUTPUT_SCHEMA =
  "只输出 JSON：title（标题）、summary（一句话摘要）、sections（正文段落数组，每项包含 heading 小标题与 content 正文）、selling_points（卖点数组）、hashtags（话题标签数组）、style（配图风格）、prompt（配图提示词）、negative_prompt（负向提示词）。文章要像真实用户分享，避免夸大宣传。";

export function seedingArticleCopySkillContent(): SkillVersionContent {
  return {
    executorType: "atomic",
    inputSchema: {
      type: "object",
      required: ["label", "guide", "source", "mediaType", "mediaSummary"],
      properties: {
        label: { type: "string" },
        guide: { type: "string" },
        source: { type: "string" },
        mediaType: { type: "string" },
        mediaSummary: { type: "string" },
      },
    },
    outputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        summary: { type: "string" },
        sections: { type: "array" },
        selling_points: { type: "array" },
        hashtags: { type: "array" },
        style: { type: "string" },
        prompt: { type: "string" },
        negative_prompt: { type: "string" },
        risks: { type: "string" },
      },
    },
    systemPrompt: "你是资深短视频内容策划，只输出 JSON，不要输出 Markdown 代码块或解释。",
    userPromptTemplate: [
      "任务类型：{{label}}",
      "分析要求：{{guide}}",
      "素材类型：{{mediaType}}",
      "素材来源：{{source}}",
      "素材解析：{{mediaSummary}}",
      SEEDING_OUTPUT_SCHEMA,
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
  const created = await createSkill({ slug, name, category: "存量迁移", createdBy: adminId, content });
  const published = await publishSkillVersion(created.skill.id, 1, adminId);
  return { id: created.skill.id, version: published.version };
}

/** 幂等准备 AI 种草文章的单步 copy 场景。 */
export async function ensureLegacySeedingArticleScenario(
  input: SeedInput,
): Promise<LegacySeedingArticleSeed> {
  const copySlug = slugOf("legacy_seeding_article_copy", input.suffix);
  const scenarioSlug = slugOf(LEGACY_SEEDING_ARTICLE_SCENARIO_SLUG, input.suffix);

  const copy = await ensureSkill(
    copySlug,
    "AI 种草文章",
    seedingArticleCopySkillContent(),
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
      title: "AI 种草文章",
      subtitle: "按文章类型、平台与篇幅生成真实体验感的种草长文",
      category: "存量迁移",
      createdBy: input.adminId,
      content: {
        executionMode: "sequence",
        stepsConfig: [
          {
            stepKey: "copy",
            skillSlug: copySlug,
            skillVersion: copy.version.version,
            inputs: {
              label: "$input.label",
              guide: "$input.guide",
              source: "$input.source",
              mediaType: "$input.mediaType",
              mediaSummary: "$input.mediaSummary",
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
    copySkillId: copy.id,
    copySkillSlug: copySlug,
    copyVersion: copy.version.version,
    scenarioId,
    scenarioSlug,
    scenarioVersion,
  };
}
