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

export const LEGACY_COMPOSE_IMAGE_SCENARIO_SLUG = "legacy_compose_image";

type SeedInput = {
  adminId: string;
  suffix?: string;
};

export type LegacyComposeImageSeed = {
  generateSkillId: number;
  generateSkillSlug: string;
  generateVersion: number;
  scenarioId: number;
  scenarioSlug: string;
  scenarioVersion: number;
};

function slugOf(base: string, suffix?: string): string {
  const clean = (suffix ?? "").toLowerCase().replace(/[^a-z0-9_]/g, "");
  return clean ? `${base}_${clean}`.slice(0, 64) : base;
}

/** 换装/换品与电商图集：Prompt 在旧入口组装，场景负责异步生图与参考图透传。 */
export function composeImageSkillContent(): SkillVersionContent {
  return {
    executorType: "atomic",
    inputSchema: {
      type: "object",
      required: ["prompt", "referenceUrlsJson", "aspectRatio", "resolution", "scene", "provider"],
      properties: {
        prompt: { type: "string" },
        referenceUrlsJson: { type: "string" },
        aspectRatio: { type: "string" },
        resolution: { type: "string" },
        scene: { type: "string" },
        provider: { type: "string" },
      },
    },
    outputSchema: {},
    userPromptTemplate: "{{prompt}}",
    capabilityBindings: {
      image: {
        capability: "image.generate",
        referenceUrls: ["{{referenceUrlsJson}}"],
        options: {
          aspect_ratio: "{{aspectRatio}}",
          resolution: "{{resolution}}",
          scene: "{{scene}}",
          provider: "{{provider}}",
        },
      },
    },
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

/** 幂等准备换装/换品的异步生图场景。 */
export async function ensureLegacyComposeImageScenario(
  input: SeedInput,
): Promise<LegacyComposeImageSeed> {
  const generateSlug = slugOf("legacy_compose_image_generate", input.suffix);
  const scenarioSlug = slugOf(LEGACY_COMPOSE_IMAGE_SCENARIO_SLUG, input.suffix);

  const generate = await ensureSkill(
    generateSlug,
    "换装换品生图",
    composeImageSkillContent(),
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
      title: "换装/换品生图",
      subtitle: "按参考图与物品图异步生成换装、换品或电商图集",
      category: "存量迁移",
      createdBy: input.adminId,
      content: {
        executionMode: "sequence",
        stepsConfig: [
          {
            stepKey: "generate",
            skillSlug: generateSlug,
            skillVersion: generate.version.version,
            inputs: {
              prompt: "$input.prompt",
              referenceUrlsJson: "$input.referenceUrlsJson",
              aspectRatio: "$input.aspectRatio",
              resolution: "$input.resolution",
              scene: "$input.scene",
              provider: "$input.provider",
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
    generateSkillId: generate.id,
    generateSkillSlug: generateSlug,
    generateVersion: generate.version.version,
    scenarioId,
    scenarioSlug,
    scenarioVersion,
  };
}
