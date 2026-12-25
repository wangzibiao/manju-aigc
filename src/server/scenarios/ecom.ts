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

export const ECOM_MAIN_SET_SLUG = "ecom_main_set";

type SeedInput = {
  adminId: string;
  /** 测试或多环境隔离时拼到 slug 末尾（只允许小写字母、数字、下划线）。 */
  suffix?: string;
};

export type EcomVisualSeed = {
  visionSkillId: number;
  visionSkillSlug: string;
  visionVersion: number;
  copySkillId: number;
  copySkillSlug: string;
  copyVersion: number;
  plannerSkillId: number;
  plannerSkillSlug: string;
  plannerVersion: number;
  scenarioId: number;
  scenarioSlug: string;
  scenarioVersion: number;
};

function slugOf(base: string, suffix?: string): string {
  const clean = (suffix ?? "").toLowerCase().replace(/[^a-z0-9_]/g, "");
  return clean ? `${base}_${clean}`.slice(0, 64) : base;
}

export function visionSkillContent(): SkillVersionContent {
  return {
    executorType: "atomic",
    inputSchema: {
      type: "object",
      required: ["imageUrl"],
      properties: { imageUrl: { type: "string", minLength: 1 } },
    },
    outputSchema: {
      type: "object",
      required: ["text"],
      properties: { text: { type: "string" } },
    },
    systemPrompt: "你是电商视觉分析助手，请输出适合后续文案创作的结构化描述。",
    userPromptTemplate: "分析这张商品图片并总结卖点：{{imageUrl}}",
    capabilityBindings: { vision: { scene: "vision_analyze" } },
  };
}

export function copySkillContent(): SkillVersionContent {
  return {
    executorType: "atomic",
    inputSchema: {
      type: "object",
      required: ["productName", "image_analysis"],
      properties: {
        productName: { type: "string", minLength: 1 },
        image_analysis: { type: "string" },
      },
    },
    outputSchema: {
      type: "object",
      required: ["title", "selling_points"],
      properties: {
        title: { type: "string" },
        selling_points: { type: "array" },
      },
    },
    systemPrompt: "你是电商主图文案策划，输出标题和卖点列表。",
    userPromptTemplate:
      "商品：{{productName}}\n视觉分析：{{image_analysis}}\n请输出主图文案。",
    capabilityBindings: { copy: { scene: "copy_generate" } },
  };
}

/** 电商主图与详情页规划使用的结构化提示词 Skill。 */
export function visualPlannerSkillContent(): SkillVersionContent {
  return {
    executorType: "atomic",
    inputSchema: {
      type: "object",
      required: [
        "operation",
        "productName",
        "audience",
        "sellingPoints",
        "styleNote",
        "requirement",
        "visionSummary",
        "imageCount",
        "outputContract",
      ],
      properties: {
        operation: { type: "string" },
        productName: { type: "string" },
        audience: { type: "string" },
        sellingPoints: { type: "string" },
        styleNote: { type: "string" },
        requirement: { type: "string" },
        visionSummary: { type: "string" },
        imageCount: { type: "string" },
        outputContract: { type: "string" },
      },
    },
    outputSchema: {
      type: "object",
      required: ["cards"],
      properties: {
        product_name: { type: "string" },
        summary: { type: "string" },
        audience: { type: "string" },
        driving_force: { type: "string" },
        style_lock: { type: "object" },
        assumptions: { type: "array" },
        blocked: { type: "array" },
        cards: { type: "array", minItems: 1 },
      },
    },
    systemPrompt: [
      "你是资深电商视觉策划。你的任务是根据本次商品资料和用户要求，为指定平台与用途规划一组互相配合的商品图。",
      "必须针对当前商品、目标人群、证据和平台要求做判断，不要把通用模板原样套到所有商品。",
      "商品身份、颜色、结构、包装、数量和材质以用户提供的商品资料及参考图为准；信息不足时明确写入 assumptions，不得编造参数、认证、销量、价格、赠品、功效或评价。",
      "每张图只解决一个购买决策问题；整组图片保持商品身份和视觉风格一致，叙事任务逐张变化。",
      "默认图片内不生成文字；最终提示词必须自包含，说明商品、主体、构图、场景、机位、光线、材质、风格和一致性限制。",
      "严格遵循用户提供的 outputContract，只输出 JSON，不要 Markdown 或解释。",
    ].join("\n"),
    userPromptTemplate: [
      "本次任务：{{operation}}",
      "平台与图片角色、顺序、合规及输出 JSON 契约：",
      "{{outputContract}}",
      "商品名称（可能为空）：{{productName}}",
      "目标人群：{{audience}}",
      "用户提供的卖点：{{sellingPoints}}",
      "风格偏好：{{styleNote}}",
      "补充要求与合规说明：{{requirement}}",
      "参考图视觉分析：{{visionSummary}}",
      "参考图数量：{{imageCount}}",
      "请先综合判断当前商品最重要的购买决策与信息缺口，再按 outputContract 逐图输出方案和可直接提交给生图模型的提示词。",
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
  const created = await createSkill({ slug, name, category: "电商", createdBy: adminId, content });
  const published = await publishSkillVersion(created.skill.id, 1, adminId);
  return { id: created.skill.id, version: published.version };
}

/**
 * 幂等准备电商主图 `vision → copy` 切片：
 * 两个 Skill + 一个 sequence 场景，已存在且已发布时直接复用。
 */
export async function ensureEcomVisualScenario(input: SeedInput): Promise<EcomVisualSeed> {
  const visionSlug = slugOf("ecom_image_understand", input.suffix);
  const copySlug = slugOf("ecom_visual_copy", input.suffix);
  const plannerSlug = slugOf("ecom_visual_planner", input.suffix);
  const scenarioSlug = slugOf(ECOM_MAIN_SET_SLUG, input.suffix);

  const vision = await ensureSkill(
    visionSlug,
    "电商图片理解",
    visionSkillContent(),
    input.adminId,
  );
  const copy = await ensureSkill(copySlug, "电商主图文案", copySkillContent(), input.adminId);
  const planner = await ensureSkill(
    plannerSlug,
    "电商视觉规划（主图 / 详情页）",
    visualPlannerSkillContent(),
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
      title: "电商主图视觉规划",
      subtitle: "上传商品图，自动分析卖点并生成主图文案",
      category: "电商",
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
              productName: "$input.productName",
              image_analysis: "$steps.vision.text",
            },
          },
        ],
      },
    });
    const published = await publishScenarioVersion(
      created.scenario.id,
      1,
      input.adminId,
    );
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
    plannerSkillId: planner.id,
    plannerSkillSlug: plannerSlug,
    plannerVersion: planner.version.version,
    scenarioId,
    scenarioSlug,
    scenarioVersion,
  };
}
