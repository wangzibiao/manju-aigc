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

export const LEGACY_COPY_REVERSE_SCENARIO_SLUG = "legacy_copy_reverse";

type SeedInput = {
  adminId: string;
  suffix?: string;
};

export type LegacyCopyReverseSeed = {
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

/** 与 ai.ts 的 COPY_SCHEMA 保持一致，用于没有专属 Schema 的反推 operation。 */
export const COPY_REVERSE_OUTPUT_SCHEMA =
  "输出 JSON 字段：title（标题）、summary（一句话概述）、selling_points（卖点数组）、sections（分镜数组，每项含画面与口播）、camera（镜头语言）、style（风格建议）、risks（风险提示数组）、prompt（可直接复用的生成提示词）、negative_prompt（负向提示词）。";

export function copyReverseSkillContent(): SkillVersionContent {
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
        selling_points: { type: "array" },
        sections: { type: "array" },
        camera: { type: "string" },
        style: { type: "string" },
        risks: { type: ["array", "string"] },
        prompt: { type: "string" },
        negative_prompt: { type: "string" },
      },
    },
    systemPrompt: "你是资深短视频内容策划，只输出 JSON，不要输出 Markdown 代码块或解释。",
    userPromptTemplate: [
      "任务类型：{{label}}",
      "分析要求：{{guide}}",
      "素材类型：{{mediaType}}",
      "素材来源：{{source}}",
      "素材解析：{{mediaSummary}}",
      COPY_REVERSE_OUTPUT_SCHEMA,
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

/** 幂等准备通用反推文案的单步 copy 场景（无专属 Schema 的 operation 共用）。 */
export async function ensureLegacyCopyReverseScenario(
  input: SeedInput,
): Promise<LegacyCopyReverseSeed> {
  const copySlug = slugOf("legacy_copy_reverse_copy", input.suffix);
  const scenarioSlug = slugOf(LEGACY_COPY_REVERSE_SCENARIO_SLUG, input.suffix);

  const copy = await ensureSkill(
    copySlug,
    "通用文案反推",
    copyReverseSkillContent(),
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
      title: "通用文案反推",
      subtitle: "按 operation 指引反推标题、分镜、卖点与可复用提示词",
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
