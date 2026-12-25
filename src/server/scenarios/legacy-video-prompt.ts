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

export const LEGACY_VIDEO_PROMPT_SCENARIO_SLUG = "legacy_video_prompt";

type SeedInput = {
  adminId: string;
  suffix?: string;
};

export type LegacyVideoPromptSeed = {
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

/** 与 creations.ts 的 VIDEO_PROMPT_SCHEMA 保持一致。 */
export const VIDEO_PROMPT_OUTPUT_SCHEMA =
  "只输出 JSON：camera（镜头语言）、rhythm（节奏）、style（画风）、storyboard_prompts（视频转分镜提示词数组，按镜头顺序拆分，每项包含画面内容与运镜方式，可直接复用到视频模型）。不要输出卖点、口播稿或电商话术。";

export function videoPromptCopySkillContent(): SkillVersionContent {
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
        camera: { type: "string" },
        rhythm: { type: "string" },
        style: { type: "string" },
        storyboard_prompts: { type: "array" },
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
      VIDEO_PROMPT_OUTPUT_SCHEMA,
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

/** 幂等准备视频提示词反推的单步 copy 场景。 */
export async function ensureLegacyVideoPromptScenario(
  input: SeedInput,
): Promise<LegacyVideoPromptSeed> {
  const copySlug = slugOf("legacy_video_prompt_copy", input.suffix);
  const scenarioSlug = slugOf(LEGACY_VIDEO_PROMPT_SCENARIO_SLUG, input.suffix);

  const copy = await ensureSkill(
    copySlug,
    "视频提示词反推",
    videoPromptCopySkillContent(),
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
      title: "视频提示词反推",
      subtitle: "拆解镜头语言、节奏与画风，按镜头顺序输出可复用分镜提示词",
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
