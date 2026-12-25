import { PlatformError } from "@/server/platform-error";
import {
  createScenario,
  getScenariosWithActiveVersionsBySlugs,
  publishScenarioVersion,
} from "@/server/scenarios/store";
import { ensurePresetSkills, SKILL_PRESETS } from "@/server/skills/presets";
import { getSkillsWithActiveVersionsBySlugs } from "@/server/skills/versioning";

export type PresetScenarioStep = {
  stepKey: string;
  skillSlug: string;
  inputs: Record<string, unknown>;
};

export type PresetScenarioDefinition = {
  slug: string;
  title: string;
  subtitle: string;
  category: string;
  sort: number;
  steps: PresetScenarioStep[];
  defaultInputs?: Record<string, string>;
};

export type PresetScenarioSeedItem = {
  slug: string;
  title: string;
  status: "created" | "existed";
  scenarioId: number;
  scenarioVersion: number;
};

export type PresetScenarioSeedResult = {
  total: number;
  created: number;
  existed: number;
  items: PresetScenarioSeedItem[];
};

const VIDEO_REVERSE_DEFAULTS = { platform: "抖音", content: "无" };

export const PRESET_SCENARIOS: PresetScenarioDefinition[] = [
  {
    slug: "product_visual_chain",
    title: "商品图一键出种草图",
    subtitle: "上传商品图，自动分析画面与卖点 → 生成带货文案 → 按平台风格出图",
    category: "组合场景",
    sort: 2,
    defaultInputs: { platform: "小红书", extraPrompt: "无" },
    steps: [
      {
        stepKey: "understand",
        skillSlug: "preset_image_prompt",
        inputs: {
          source: "$input.productImage",
          content: "$input.extraPrompt",
        },
      },
      {
        stepKey: "copy",
        skillSlug: "preset_commerce_script",
        inputs: {
          source: "$steps.understand.result",
          platform: "$input.platform",
          content: "$input.extraPrompt",
        },
      },
      {
        stepKey: "generate",
        skillSlug: "preset_ecom_gallery",
        inputs: {
          images: "$input.productImage",
          style: "$input.platform",
          prompt: "$steps.copy.result",
        },
      },
    ],
  },
  {
    slug: "viral_video_rewrite_script",
    title: "爆款视频改写带货脚本",
    subtitle: "粘贴视频链接或文案，反推原脚本 → 改写成新文案 → 生成带货脚本",
    category: "组合场景",
    sort: 1,
    defaultInputs: { platform: "抖音", content: "无" },
    steps: [
      {
        stepKey: "reverse",
        skillSlug: "preset_video_script_reverse",
        inputs: {
          source: "$input.source",
          platform: "$input.platform",
          content: "$input.content",
        },
      },
      {
        stepKey: "rewrite",
        skillSlug: "preset_rewrite",
        inputs: {
          source: "$steps.reverse.result",
          content: "$input.content",
        },
      },
      {
        stepKey: "script",
        skillSlug: "preset_commerce_script",
        inputs: {
          source: "$steps.rewrite.result",
          platform: "$input.platform",
          content: "$input.content",
        },
      },
    ],
  },
  {
    slug: "product_seeding_article",
    title: "商品图一键种草文章",
    subtitle: "上传商品图，自动分析画面与卖点 → 生成带货脚本 → 写成种草文章",
    category: "组合场景",
    sort: 6,
    defaultInputs: {
      platform: "小红书",
      extraPrompt: "无",
      settings: "文章类型：种草笔记；发布平台：小红书；篇幅：约 800 字",
    },
    steps: [
      {
        stepKey: "understand",
        skillSlug: "preset_image_prompt",
        inputs: {
          source: "$input.productImage",
          content: "$input.extraPrompt",
        },
      },
      {
        stepKey: "script",
        skillSlug: "preset_commerce_script",
        inputs: {
          source: "$steps.understand.result",
          platform: "$input.platform",
          content: "$input.extraPrompt",
        },
      },
      {
        stepKey: "article",
        skillSlug: "preset_seeding_article",
        inputs: {
          source: "$steps.script.result",
          content: "$input.extraPrompt",
          settings: "$input.settings",
        },
      },
    ],
  },
  {
    slug: "video_to_seeding_article",
    title: "爆款视频改写种草文章",
    subtitle: "粘贴视频链接或文案，反推原脚本 → 改写成新文案 → 生成种草文章",
    category: "组合场景",
    sort: 5,
    defaultInputs: {
      platform: "小红书",
      content: "无",
      settings: "文章类型：种草笔记；发布平台：小红书；篇幅：约 800 字",
    },
    steps: [
      {
        stepKey: "reverse",
        skillSlug: "preset_video_script_reverse",
        inputs: {
          source: "$input.source",
          platform: "$input.platform",
          content: "$input.content",
        },
      },
      {
        stepKey: "rewrite",
        skillSlug: "preset_rewrite",
        inputs: {
          source: "$steps.reverse.result",
          content: "$input.content",
        },
      },
      {
        stepKey: "article",
        skillSlug: "preset_seeding_article",
        inputs: {
          source: "$steps.rewrite.result",
          content: "$input.content",
          settings: "$input.settings",
        },
      },
    ],
  },
  {
    slug: "audio_rewrite_script",
    title: "音频转带货脚本",
    subtitle: "提交音频链接，自动转写口播文案 → 改写优化 → 生成带货脚本",
    category: "组合场景",
    sort: 4,
    defaultInputs: { platform: "抖音", content: "无" },
    steps: [
      {
        stepKey: "transcribe",
        skillSlug: "preset_audio_extract",
        inputs: {
          sourceUrl: "$input.audioUrl",
        },
      },
      {
        stepKey: "rewrite",
        skillSlug: "preset_rewrite",
        inputs: {
          source: "$steps.transcribe.transcript",
          content: "$input.content",
        },
      },
      {
        stepKey: "script",
        skillSlug: "preset_commerce_script",
        inputs: {
          source: "$steps.rewrite.result",
          platform: "$input.platform",
          content: "$input.content",
        },
      },
    ],
  },
  {
    slug: "viral_video_storyboard_prompt",
    title: "爆款视频分镜提示词",
    subtitle: "拆解带货视频的卖点、演示与转化话术 → 生成逐镜分镜提示词",
    category: "组合场景",
    sort: 3,
    defaultInputs: { platform: "抖音", content: "无" },
    steps: [
      {
        stepKey: "analyze",
        skillSlug: "preset_commerce_video_reverse",
        inputs: {
          source: "$input.source",
          platform: "$input.platform",
          content: "$input.content",
        },
      },
      {
        stepKey: "storyboard",
        skillSlug: "preset_video_prompt",
        inputs: {
          source: "$steps.analyze.result",
          content: "$input.content",
        },
      },
    ],
  },
  {
    slug: "video_script_reverse",
    title: "视频文案提取",
    subtitle: "粘贴视频链接或解析文案，整理分场脚本、卖点与风险提示",
    category: "视频反推",
    sort: -1,
    defaultInputs: VIDEO_REVERSE_DEFAULTS,
    steps: [
      {
        stepKey: "reverse",
        skillSlug: "preset_video_script_reverse",
        inputs: {
          source: "$input.source",
          platform: "$input.platform",
          content: "$input.content",
        },
      },
    ],
  },
  {
    slug: "talking_video_reverse",
    title: "口播视频反推",
    subtitle: "拆解口播逐句台词、停顿节奏与镜头建议",
    category: "视频反推",
    sort: -2,
    defaultInputs: VIDEO_REVERSE_DEFAULTS,
    steps: [
      {
        stepKey: "reverse",
        skillSlug: "preset_talking_video_reverse",
        inputs: {
          source: "$input.source",
          platform: "$input.platform",
          content: "$input.content",
        },
      },
    ],
  },
  {
    slug: "dance_action_reverse",
    title: "舞蹈动作反推",
    subtitle: "按节拍拆解动作要点、镜头切换与音乐卡点",
    category: "视频反推",
    sort: -3,
    defaultInputs: VIDEO_REVERSE_DEFAULTS,
    steps: [
      {
        stepKey: "reverse",
        skillSlug: "preset_dance_action_reverse",
        inputs: {
          source: "$input.source",
          platform: "$input.platform",
          content: "$input.content",
        },
      },
    ],
  },
  {
    slug: "drama_script_reverse",
    title: "短剧脚本反推",
    subtitle: "拆解人物关系、冲突推进、反转节点与关键台词",
    category: "视频反推",
    sort: -4,
    defaultInputs: VIDEO_REVERSE_DEFAULTS,
    steps: [
      {
        stepKey: "reverse",
        skillSlug: "preset_drama_script_reverse",
        inputs: {
          source: "$input.source",
          platform: "$input.platform",
          content: "$input.content",
        },
      },
    ],
  },
  {
    slug: "commerce_video_reverse",
    title: "带货视频反推",
    subtitle: "拆解爆款带货视频的卖点、演示步骤与转化话术",
    category: "视频反推",
    sort: -5,
    defaultInputs: VIDEO_REVERSE_DEFAULTS,
    steps: [
      {
        stepKey: "reverse",
        skillSlug: "preset_commerce_video_reverse",
        inputs: {
          source: "$input.source",
          platform: "$input.platform",
          content: "$input.content",
        },
      },
    ],
  },
  {
    slug: "image_prompt_reverse",
    title: "图片提示词反推",
    subtitle: "上传参考图，输出画面分析、可复用提示词与负向提示词",
    category: "提示词反推",
    sort: -6,
    defaultInputs: { content: "无" },
    steps: [
      {
        stepKey: "reverse",
        skillSlug: "preset_image_prompt",
        inputs: {
          source: "$input.imageSource",
          content: "$input.content",
        },
      },
    ],
  },
  {
    slug: "video_prompt_reverse",
    title: "视频提示词反推",
    subtitle: "粘贴视频链接或描述，生成镜头语言拆解与分镜提示词",
    category: "提示词反推",
    sort: -7,
    defaultInputs: { content: "无" },
    steps: [
      {
        stepKey: "reverse",
        skillSlug: "preset_video_prompt",
        inputs: {
          source: "$input.source",
          content: "$input.content",
        },
      },
    ],
  },
  {
    slug: "audio_to_copy",
    title: "音频转文案",
    subtitle: "提交音频链接，自动转写为可继续创作的口播文案",
    category: "音频处理",
    sort: -8,
    steps: [
      {
        stepKey: "transcribe",
        skillSlug: "preset_audio_extract",
        inputs: {
          sourceUrl: "$input.audioUrl",
        },
      },
    ],
  },
  {
    slug: "copy_rewrite",
    title: "文案改写",
    subtitle: "粘贴原文或素材，生成改写主稿与 3 个不同风格版本",
    category: "文案创作",
    sort: -9,
    defaultInputs: { content: "无" },
    steps: [
      {
        stepKey: "rewrite",
        skillSlug: "preset_rewrite",
        inputs: {
          source: "$input.source",
          content: "$input.content",
        },
      },
    ],
  },
  {
    slug: "commerce_script",
    title: "带货脚本生成",
    subtitle: "填写产品信息与发布平台，生成开场、演示、对比与促单脚本",
    category: "文案创作",
    sort: -10,
    defaultInputs: { platform: "抖音", content: "无" },
    steps: [
      {
        stepKey: "script",
        skillSlug: "preset_commerce_script",
        inputs: {
          source: "$input.source",
          platform: "$input.platform",
          content: "$input.content",
        },
      },
    ],
  },
  {
    slug: "seeding_article",
    title: "AI种草文章",
    subtitle: "按商品素材与文章设置，生成标题、正文、卖点与话题标签",
    category: "文案创作",
    sort: -11,
    defaultInputs: {
      content: "无",
      settings: "文章类型：种草笔记；发布平台：小红书；篇幅：约 800 字",
    },
    steps: [
      {
        stepKey: "article",
        skillSlug: "preset_seeding_article",
        inputs: {
          source: "$input.source",
          content: "$input.content",
          settings: "$input.settings",
        },
      },
    ],
  },
  {
    slug: "image_swap",
    title: "AI一键换装",
    subtitle: "上传服饰图与真人参考图，按指定姿势与角度生成换装效果图",
    category: "AI 生图",
    sort: -12,
    defaultInputs: { pose: "自然站立", angle: "平视中景", extraPrompt: "无" },
    steps: [
      {
        stepKey: "generate",
        skillSlug: "preset_image_swap",
        inputs: {
          item: "$input.outfitImage",
          reference: "$input.personImage",
          pose: "$input.pose",
          angle: "$input.angle",
          prompt: "$input.extraPrompt",
        },
      },
    ],
  },
  {
    slug: "item_replace",
    title: "AI物品替换",
    subtitle: "上传物品图与参考图，把参考画面中的物品替换为指定商品",
    category: "AI 生图",
    sort: -13,
    defaultInputs: { extraPrompt: "无" },
    steps: [
      {
        stepKey: "generate",
        skillSlug: "preset_item_replace",
        inputs: {
          item: "$input.itemImage",
          reference: "$input.referenceImage",
          prompt: "$input.extraPrompt",
        },
      },
    ],
  },
  {
    slug: "ecom_gallery",
    title: "AI图文带货（快速单图）",
    subtitle: "上传商品图，按平台风格快速生成一张带货种草图",
    category: "AI 生图",
    sort: -14,
    defaultInputs: { style: "小红书", extraPrompt: "无" },
    steps: [
      {
        stepKey: "generate",
        skillSlug: "preset_ecom_gallery",
        inputs: {
          images: "$input.productImage",
          style: "$input.style",
          prompt: "$input.extraPrompt",
        },
      },
    ],
  },
];

function collectInputFields(value: unknown, out: Set<string>): void {
  if (typeof value === "string") {
    const match = /^\$input\.([a-zA-Z0-9_.[\]]+)$/.exec(value.trim());
    if (match?.[1]) out.add(match[1]);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectInputFields(item, out));
    return;
  }
  if (value && typeof value === "object") {
    Object.values(value as Record<string, unknown>).forEach((item) =>
      collectInputFields(item, out),
    );
  }
}

type StepOutputRef = { stepKey: string; field: string };

function collectStepOutputRefs(value: unknown, out: StepOutputRef[]): void {
  if (typeof value === "string") {
    const match = /^\$steps\.([a-zA-Z0-9_]+)\.([a-zA-Z0-9_.[\]]+)$/.exec(value.trim());
    if (match?.[1] && match[2]) {
      const field = match[2].split(/[.[]/, 1)[0] ?? "";
      if (field) out.push({ stepKey: match[1], field });
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectStepOutputRefs(item, out));
    return;
  }
  if (value && typeof value === "object") {
    Object.values(value as Record<string, unknown>).forEach((item) =>
      collectStepOutputRefs(item, out),
    );
  }
}

function propertiesOf(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object") return {};
  const properties = (value as Record<string, unknown>).properties;
  return properties && typeof properties === "object"
    ? (properties as Record<string, unknown>)
    : {};
}

function assertPresetScenarioDefinitions(): void {
  const presets = new Map(SKILL_PRESETS.map((preset) => [preset.slug, preset]));
  const seen = new Set<string>();
  for (const scenario of PRESET_SCENARIOS) {
    if (seen.has(scenario.slug)) {
      throw new Error(`预设场景 slug 重复：${scenario.slug}`);
    }
    seen.add(scenario.slug);
    const referencedFields = new Set<string>();
    const stepKeys = new Set<string>();
    const outputFieldsByStep = new Map<string, Set<string>>();
    for (const step of scenario.steps) {
      if (stepKeys.has(step.stepKey)) {
        throw new Error(`预设场景 ${scenario.slug} 的步骤标识重复：${step.stepKey}`);
      }
      const skill = presets.get(step.skillSlug);
      if (!skill) {
        throw new Error(`预设场景 ${scenario.slug} 引用了不存在的预设技能 ${step.skillSlug}`);
      }
      const schema =
        skill.content.inputSchema && typeof skill.content.inputSchema === "object"
          ? (skill.content.inputSchema as Record<string, unknown>)
          : {};
      const properties = propertiesOf(schema);
      const required = Array.isArray(schema.required) ? schema.required : [];
      for (const key of Object.keys(step.inputs)) {
        if (!Object.prototype.hasOwnProperty.call(properties, key)) {
          throw new Error(`预设场景 ${scenario.slug} 的步骤输入 ${key} 未在技能中声明`);
        }
      }
      for (const key of required) {
        if (typeof key === "string" && !Object.prototype.hasOwnProperty.call(step.inputs, key)) {
          throw new Error(`预设场景 ${scenario.slug} 缺少技能必填输入 ${key}`);
        }
      }
      const stepRefs: StepOutputRef[] = [];
      collectStepOutputRefs(step.inputs, stepRefs);
      for (const ref of stepRefs) {
        const outputs = outputFieldsByStep.get(ref.stepKey);
        if (!outputs) {
          throw new Error(
            `预设场景 ${scenario.slug} 的步骤 ${step.stepKey} 引用了未定义或未先执行的步骤 ${ref.stepKey}`,
          );
        }
        if (!outputs.has(ref.field)) {
          throw new Error(
            `预设场景 ${scenario.slug} 的步骤 ${step.stepKey} 引用了步骤 ${ref.stepKey} 未声明的输出 ${ref.field}`,
          );
        }
      }
      collectInputFields(step.inputs, referencedFields);
      const outputSchema =
        skill.content.outputSchema && typeof skill.content.outputSchema === "object"
          ? (skill.content.outputSchema as Record<string, unknown>)
          : {};
      outputFieldsByStep.set(step.stepKey, new Set(Object.keys(propertiesOf(outputSchema))));
      stepKeys.add(step.stepKey);
    }
    for (const key of Object.keys(scenario.defaultInputs ?? {})) {
      if (!referencedFields.has(key)) {
        throw new Error(`预设场景 ${scenario.slug} 的默认输入 ${key} 未被步骤引用`);
      }
    }
  }
}

assertPresetScenarioDefinitions();

/**
 * 按预设技能补齐缺失的业务场景并发布；已存在的同 slug 场景保持原样，不覆盖用户改动。
 */
export async function ensurePresetScenarios(input: {
  adminId: string;
}): Promise<PresetScenarioSeedResult> {
  await ensurePresetSkills(input.adminId);

  const skillSlugs = [
    ...new Set(
      PRESET_SCENARIOS.flatMap((scenario) => scenario.steps.map((step) => step.skillSlug)),
    ),
  ];
  const activeSkills = await getSkillsWithActiveVersionsBySlugs(skillSlugs);
  const versionBySlug = new Map<string, number>();
  for (const slug of skillSlugs) {
    const active = activeSkills.get(slug);
    if (!active || !active.version) {
      throw new PlatformError(
        "VERSION_STATE_INVALID",
        `预设技能 ${slug} 未发布，无法补齐预设场景，请先在技能列表中重新上线`,
        409,
      );
    }
    versionBySlug.set(slug, active.version.version);
  }

  const existingBySlug = await getScenariosWithActiveVersionsBySlugs(
    PRESET_SCENARIOS.map((definition) => definition.slug),
  );
  const items: PresetScenarioSeedItem[] = [];
  for (const definition of PRESET_SCENARIOS) {
    const existing = existingBySlug.get(definition.slug);
    if (existing) {
      if (!existing.version) {
        throw new PlatformError(
          "VERSION_STATE_INVALID",
          `场景 ${definition.slug} 已存在但没有已发布版本`,
          409,
        );
      }
      items.push({
        slug: definition.slug,
        title: existing.scenario.title,
        status: "existed",
        scenarioId: existing.scenario.id,
        scenarioVersion: existing.version.version,
      });
      continue;
    }

    const created = await createScenario({
      slug: definition.slug,
      title: definition.title,
      subtitle: definition.subtitle,
      category: definition.category,
      sort: definition.sort,
      memberLevelMin: 0,
      createdBy: input.adminId,
      content: {
        executionMode: "sequence",
        stepsConfig: definition.steps.map((step, index) => {
          const skillVersion = versionBySlug.get(step.skillSlug);
          if (!skillVersion) {
            throw new PlatformError(
              "VERSION_STATE_INVALID",
              `预设技能 ${step.skillSlug} 未发布`,
              409,
            );
          }
          return {
            stepKey: step.stepKey,
            skillSlug: step.skillSlug,
            skillVersion,
            inputs: step.inputs,
            dependsOn: index === 0 ? [] : [definition.steps[index - 1]!.stepKey],
          };
        }),
        defaultInputs: definition.defaultInputs ?? {},
      },
    });
    const published = await publishScenarioVersion(created.scenario.id, 1, input.adminId);
    items.push({
      slug: definition.slug,
      title: definition.title,
      status: "created",
      scenarioId: created.scenario.id,
      scenarioVersion: published.version.version,
    });
  }

  const created = items.filter((item) => item.status === "created").length;
  return {
    total: items.length,
    created,
    existed: items.length - created,
    items,
  };
}
