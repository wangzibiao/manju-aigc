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

export const LEGACY_AUDIO_EXTRACT_SCENARIO_SLUG = "legacy_audio_extract";

type SeedInput = {
  adminId: string;
  suffix?: string;
};

export type LegacyAudioExtractSeed = {
  transcribeSkillId: number;
  transcribeSkillSlug: string;
  transcribeVersion: number;
  scenarioId: number;
  scenarioSlug: string;
  scenarioVersion: number;
};

function slugOf(base: string, suffix?: string): string {
  const clean = (suffix ?? "").toLowerCase().replace(/[^a-z0-9_]/g, "");
  return clean ? `${base}_${clean}`.slice(0, 64) : base;
}

export function audioTranscribeSkillContent(): SkillVersionContent {
  return {
    executorType: "builtin_processor",
    processorKey: "audio_transcribe",
    inputSchema: {
      type: "object",
      required: ["sourceUrl"],
      properties: {
        sourceUrl: { type: "string" },
      },
    },
    outputSchema: {
      type: "object",
      properties: {
        transcript: { type: "string" },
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

/** 幂等准备音频转写的内置处理器场景。 */
export async function ensureLegacyAudioExtractScenario(
  input: SeedInput,
): Promise<LegacyAudioExtractSeed> {
  const transcribeSlug = slugOf("legacy_audio_extract_transcribe", input.suffix);
  const scenarioSlug = slugOf(LEGACY_AUDIO_EXTRACT_SCENARIO_SLUG, input.suffix);

  const transcribe = await ensureSkill(
    transcribeSlug,
    "音频转写",
    audioTranscribeSkillContent(),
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
      title: "音频转文案",
      subtitle: "调用语音转写能力输出转写文本，供反推结果整理",
      category: "存量迁移",
      createdBy: input.adminId,
      content: {
        executionMode: "sequence",
        stepsConfig: [
          {
            stepKey: "transcribe",
            skillSlug: transcribeSlug,
            skillVersion: transcribe.version.version,
            inputs: { sourceUrl: "$input.sourceUrl" },
          },
        ],
      },
    });
    const published = await publishScenarioVersion(created.scenario.id, 1, input.adminId);
    scenarioId = created.scenario.id;
    scenarioVersion = published.version.version;
  }

  return {
    transcribeSkillId: transcribe.id,
    transcribeSkillSlug: transcribeSlug,
    transcribeVersion: transcribe.version.version,
    scenarioId,
    scenarioSlug,
    scenarioVersion,
  };
}
