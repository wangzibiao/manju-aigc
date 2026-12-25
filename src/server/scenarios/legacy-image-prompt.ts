import { PlatformError } from "@/server/platform-error";
import { getOperationManifest } from "@/server/registry/manifests";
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

export const LEGACY_IMAGE_PROMPT_SCENARIO_SLUG = "legacy_image_prompt";

type SeedInput = {
  adminId: string;
  suffix?: string;
};

export type LegacyImagePromptSeed = {
  visionSkillId: number;
  visionSkillSlug: string;
  visionVersion: number;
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

/** 与能力注册表 operation:image_prompt 的 manifest 提示词保持一致。 */
export const IMAGE_PROMPT_GUIDE =
  getOperationManifest("image_prompt")?.prompt ??
  "请分析图片的主题、主体、构图、风格与光线，并输出可直接复用的相似图片提示词；不需要分镜或镜头脚本。";

/** 与 creations.ts 的 IMAGE_PROMPT_SCHEMA 保持一致。 */
export const IMAGE_PROMPT_OUTPUT_SCHEMA =
  "只输出 JSON：theme（图片主题）、subject（画面主体）、composition（构图）、style（画面风格）、lighting（光线）、similar_prompts（相似图片提示词数组，3 条，中英文各至少一条，可直接复用到图片模型）。不要输出分镜、镜头脚本或视频相关内容。";

export function imagePromptVisionSkillContent(): SkillVersionContent {
  return {
    executorType: "atomic",
    inputSchema: {
      type: "object",
      required: ["imageUrl"],
      properties: { imageUrl: { type: "string", minLength: 1 } },
    },
    outputSchema: {
      type: "object",
      properties: {
        主体: { type: "string" },
        场景: { type: "string" },
        构图: { type: "string" },
        镜头: { type: "string" },
        光线: { type: "string" },
        色彩: { type: "string" },
        材质: { type: "string" },
        风格: { type: "string" },
        画质参数: { type: "string" },
        可复用提示词: { type: "string" },
      },
    },
    systemPrompt: "你是视觉理解助手，只输出 JSON。",
    userPromptTemplate:
      "请分析这张图片，并只输出 JSON，字段使用中文：主体、场景、构图、镜头、光线、色彩、材质、风格、画质参数、可复用提示词。图片地址：{{imageUrl}}",
    capabilityBindings: { vision: { scene: "vision_analyze" } },
  };
}

export function imagePromptCopySkillContent(): SkillVersionContent {
  return {
    executorType: "atomic",
    inputSchema: {
      type: "object",
      required: ["imageAnalysis", "source", "userContent"],
      properties: {
        imageAnalysis: { type: ["object", "string"] },
        source: { type: "string" },
        userContent: { type: "string" },
      },
    },
    outputSchema: {
      type: "object",
      properties: {
        theme: { type: "string" },
        subject: { type: "string" },
        composition: { type: "string" },
        style: { type: "string" },
        lighting: { type: "string" },
        similar_prompts: { type: "array" },
        negative_prompt: { type: "string" },
      },
    },
    systemPrompt: "你是资深短视频内容策划，只输出 JSON，不要输出 Markdown 代码块或解释。",
    userPromptTemplate: [
      "任务类型：图片提示词反推",
      `分析要求：${IMAGE_PROMPT_GUIDE}`,
      "素材类型：image",
      "素材来源：{{source}}",
      "素材解析：{{imageAnalysis}}",
      "用户补充信息：{{userContent}}",
      IMAGE_PROMPT_OUTPUT_SCHEMA,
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

/**
 * 幂等准备 image_prompt 的 vision → copy 场景；
 * 已存在且已发布时直接复用，用于旧 operation 的逐个迁移与对比测试。
 */
export async function ensureLegacyImagePromptScenario(
  input: SeedInput,
): Promise<LegacyImagePromptSeed> {
  const visionSlug = slugOf("legacy_image_prompt_vision", input.suffix);
  const copySlug = slugOf("legacy_image_prompt_copy", input.suffix);
  const scenarioSlug = slugOf(LEGACY_IMAGE_PROMPT_SCENARIO_SLUG, input.suffix);

  const vision = await ensureSkill(
    visionSlug,
    "图片视觉解析",
    imagePromptVisionSkillContent(),
    input.adminId,
  );
  const copy = await ensureSkill(
    copySlug,
    "图片提示词反推",
    imagePromptCopySkillContent(),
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
      title: "图片提示词反推",
      subtitle: "分析图片主题、构图与光线，输出可复用的相似图片提示词",
      category: "存量迁移",
      createdBy: input.adminId,
      content: {
        executionMode: "sequence",
        stepsConfig: [
          {
            stepKey: "vision",
            skillSlug: visionSlug,
            skillVersion: vision.version.version,
            inputs: { imageUrl: "$input.imageUrl" },
          },
          {
            stepKey: "copy",
            skillSlug: copySlug,
            skillVersion: copy.version.version,
            inputs: {
              imageAnalysis: "$steps.vision",
              source: "$input.source",
              userContent: "$input.userContent",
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
    visionSkillId: vision.id,
    visionSkillSlug: visionSlug,
    visionVersion: vision.version.version,
    copySkillId: copy.id,
    copySkillSlug: copySlug,
    copyVersion: copy.version.version,
    scenarioId,
    scenarioSlug,
    scenarioVersion,
  };
}
