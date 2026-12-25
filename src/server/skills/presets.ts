import type { CapabilityManifest } from "@/lib/capability-manifest";
import { BUILTIN_MANIFESTS } from "@/server/registry/manifests";
import {
  createSkill,
  getSkillsWithActiveVersionsBySlugs,
  publishSkillVersion,
  type SkillVersionContent,
} from "@/server/skills/versioning";

export const PRESET_SKILL_CATEGORY = "能力预设";

export type PresetSkillDefinition = {
  slug: string;
  name: string;
  category: string;
  description: string;
  capabilityKind: CapabilityManifest["kind"];
  capabilityId: string;
  content: SkillVersionContent;
};

export type PresetSkillSeedItem = {
  slug: string;
  name: string;
  status: "created" | "existed";
  skillId: number;
  version: number;
};

export type PresetSkillSeedResult = {
  total: number;
  created: number;
  existed: number;
  items: PresetSkillSeedItem[];
};

type InputSpec = {
  key: string;
  description: string;
  ui?: "textarea";
};

type PromptSkillOptions = {
  inputs: InputSpec[];
  inputLines: string[];
  outputProperties: Record<string, unknown>;
  requiredOutputs: string[];
  outputFieldsText: string;
  systemRole: string;
};

type PresetBlueprint = Omit<PresetSkillDefinition, "slug" | "name" | "category" | "description" | "capabilityKind" | "capabilityId"> & {
  content: SkillVersionContent;
};

const TEXT = { type: "string" };
const LIST = { type: "array" };

const TEXT_BINDING = { copy: { scene: "copy_generate" } };
const VISION_BINDING = { vision: { scene: "vision_analyze" } };

function objectSchema(
  properties: Record<string, unknown>,
  required: string[],
): Record<string, unknown> {
  return { type: "object", required, properties };
}

function asyncOutputSchema(): Record<string, unknown> {
  return {
    type: "object",
    properties: { assets: LIST, message: TEXT },
  };
}

function promptSkill(
  manifest: CapabilityManifest,
  options: PromptSkillOptions,
): SkillVersionContent {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const input of options.inputs) {
    properties[input.key] = {
      type: "string",
      minLength: 1,
      description: input.description,
      ...(input.ui ? { "x-ui": input.ui } : {}),
    };
    required.push(input.key);
  }
  const userPromptTemplate = [
    manifest.prompt,
    ...options.inputLines,
    `输出要求：只输出 JSON，不要输出 Markdown 代码块或解释。JSON 字段：${options.outputFieldsText}`,
  ].join("\n");
  return {
    executorType: "atomic",
    inputSchema: objectSchema(properties, required),
    outputSchema: objectSchema(options.outputProperties, options.requiredOutputs),
    systemPrompt: `你是${options.systemRole}，只输出 JSON，不要输出 Markdown 代码块或解释。`,
    userPromptTemplate,
    capabilityBindings:
      manifest.model?.capability === "vision.analyze" ? VISION_BINDING : TEXT_BINDING,
  };
}

function optionalNote(label: string): string {
  return `${label}（无则填：无）`;
}

function sourceVideoDescription(): string {
  return "视频链接或文件；如已完成解析或转写，可直接粘贴解析结果或文案内容";
}

const VIDEO_SOURCE_INPUTS: InputSpec[] = [
  { key: "source", description: sourceVideoDescription(), ui: "textarea" },
  { key: "platform", description: optionalNote("发布平台") },
  { key: "content", description: optionalNote("补充说明"), ui: "textarea" },
];

const VIDEO_SOURCE_LINES = [
  "素材来源：{{source}}",
  "发布平台：{{platform}}",
  "补充说明：{{content}}",
];

function blueprintFor(manifest: CapabilityManifest): PresetBlueprint {
  switch (manifest.id) {
    case "video_script_reverse":
      return {
        content: promptSkill(manifest, {
          inputs: VIDEO_SOURCE_INPUTS,
          inputLines: VIDEO_SOURCE_LINES,
          outputProperties: {
            result: TEXT,
            title: TEXT,
            summary: TEXT,
            segments: LIST,
            selling_points: LIST,
            risks: LIST,
          },
          requiredOutputs: ["result"],
          outputFieldsText:
            "result（完整分场脚本全文，字符串）、title（标题，字符串）、summary（一句话概述，字符串）、segments（分场数组，每项包含 stage、duration、voiceover）、selling_points（卖点数组）、risks（风险提示数组）",
          systemRole: "资深短视频编导",
        }),
      };
    case "talking_video_reverse":
      return {
        content: promptSkill(manifest, {
          inputs: VIDEO_SOURCE_INPUTS,
          inputLines: VIDEO_SOURCE_LINES,
          outputProperties: {
            result: TEXT,
            summary: TEXT,
            lines: LIST,
            rhythm: TEXT,
            camera_notes: LIST,
          },
          requiredOutputs: ["result"],
          outputFieldsText:
            "result（逐句口播稿全文，字符串）、summary（一句话概述，字符串）、lines（逐句口播数组，每项包含 line、pause、tone）、rhythm（节奏说明，字符串）、camera_notes（镜头建议数组）",
          systemRole: "资深口播文案策划",
        }),
      };
    case "dance_action_reverse":
      return {
        content: promptSkill(manifest, {
          inputs: VIDEO_SOURCE_INPUTS,
          inputLines: VIDEO_SOURCE_LINES,
          outputProperties: {
            result: TEXT,
            summary: TEXT,
            beats: LIST,
            moves: LIST,
            transitions: LIST,
            music_tips: LIST,
          },
          requiredOutputs: ["result"],
          outputFieldsText:
            "result（拆解结果全文，字符串）、summary（一句话概述，字符串）、beats（节拍数组，每项包含 time、action、pose）、moves（动作要点数组）、transitions（镜头切换数组）、music_tips（音乐卡点说明数组）",
          systemRole: "资深舞蹈编导与短视频策划",
        }),
      };
    case "drama_script_reverse":
      return {
        content: promptSkill(manifest, {
          inputs: VIDEO_SOURCE_INPUTS,
          inputLines: VIDEO_SOURCE_LINES,
          outputProperties: {
            result: TEXT,
            summary: TEXT,
            characters: LIST,
            conflicts: LIST,
            twists: LIST,
            dialogue: LIST,
          },
          requiredOutputs: ["result"],
          outputFieldsText:
            "result（拆解结果全文，字符串）、summary（一句话概述，字符串）、characters（人物关系数组）、conflicts（冲突推进数组）、twists（反转节点数组）、dialogue（关键台词数组）",
          systemRole: "资深短剧编剧",
        }),
      };
    case "commerce_video_reverse":
      return {
        content: promptSkill(manifest, {
          inputs: VIDEO_SOURCE_INPUTS,
          inputLines: VIDEO_SOURCE_LINES,
          outputProperties: {
            result: TEXT,
            summary: TEXT,
            selling_points: LIST,
            demo_steps: LIST,
            trust_points: LIST,
            conversion_lines: LIST,
          },
          requiredOutputs: ["result"],
          outputFieldsText:
            "result（拆解结果全文，字符串）、summary（一句话概述，字符串）、selling_points（产品卖点数组）、demo_steps（演示步骤数组）、trust_points（信任背书数组）、conversion_lines（转化话术数组）",
          systemRole: "资深带货短视频策划",
        }),
      };
    case "image_prompt":
      return {
        content: promptSkill(manifest, {
          inputs: [
            { key: "source", description: "图片链接或文件" },
            { key: "content", description: optionalNote("补充说明"), ui: "textarea" },
          ],
          inputLines: ["素材来源：{{source}}", "补充说明：{{content}}"],
          outputProperties: {
            result: TEXT,
            theme: TEXT,
            subject: TEXT,
            composition: TEXT,
            style: TEXT,
            lighting: TEXT,
            similar_prompts: LIST,
            negative_prompt: TEXT,
          },
          requiredOutputs: ["result", "similar_prompts"],
          outputFieldsText:
            "result（综合分析结果全文，字符串）、theme（图片主题）、subject（画面主体）、composition（构图）、style（画面风格）、lighting（光线）、similar_prompts（可直接复用的相似图片提示词数组，3 条，中英文各至少一条）、negative_prompt（负向提示词）",
          systemRole: "视觉理解助手",
        }),
      };
    case "video_prompt":
      return {
        content: promptSkill(manifest, {
          inputs: [
            { key: "source", description: sourceVideoDescription(), ui: "textarea" },
            { key: "content", description: optionalNote("补充说明"), ui: "textarea" },
          ],
          inputLines: ["素材来源：{{source}}", "补充说明：{{content}}"],
          outputProperties: {
            result: TEXT,
            camera: TEXT,
            rhythm: TEXT,
            style: TEXT,
            storyboard_prompts: LIST,
            negative_prompt: TEXT,
          },
          requiredOutputs: ["storyboard_prompts"],
          outputFieldsText:
            "result（完整拆解结果，字符串）、camera（镜头语言）、rhythm（节奏）、style（画风）、storyboard_prompts（按镜头顺序的分镜提示词数组，每项包含画面内容与运镜方式，可直接复用到视频模型）、negative_prompt（负向提示词）",
          systemRole: "资深短视频内容策划",
        }),
      };
    case "audio_extract":
      return {
        content: {
          executorType: "builtin_processor",
          processorKey: "audio_transcribe",
          inputSchema: objectSchema(
            {
              sourceUrl: {
                type: "string",
                minLength: 1,
                description: "音频链接（http/https 可访问地址）",
              },
            },
            ["sourceUrl"],
          ),
          outputSchema: objectSchema({ transcript: TEXT }, ["transcript"]),
          capabilityBindings: {},
        },
      };
    case "rewrite":
      return {
        content: promptSkill(manifest, {
          inputs: [
            { key: "source", description: "原文/链接/文件", ui: "textarea" },
            { key: "content", description: optionalNote("补充说明"), ui: "textarea" },
          ],
          inputLines: ["素材来源：{{source}}", "补充说明：{{content}}"],
          outputProperties: {
            result: TEXT,
            versions: LIST,
            highlights: LIST,
          },
          requiredOutputs: ["result"],
          outputFieldsText:
            "result（改写后文案全文，字符串）、versions（3 个不同风格版本的数组，每项包含 style 与 content）、highlights（保留的核心卖点数组）",
          systemRole: "资深带货文案策划",
        }),
      };
    case "commerce_script":
      return {
        content: promptSkill(manifest, {
          inputs: [
            { key: "source", description: "产品信息/原文/链接/文件", ui: "textarea" },
            { key: "platform", description: optionalNote("发布平台") },
            { key: "content", description: optionalNote("补充说明"), ui: "textarea" },
          ],
          inputLines: [
            "素材来源：{{source}}",
            "发布平台：{{platform}}",
            "补充说明：{{content}}",
          ],
          outputProperties: {
            result: TEXT,
            opening: TEXT,
            demo: TEXT,
            comparison: TEXT,
            closing: TEXT,
            selling_points: LIST,
          },
          requiredOutputs: ["result"],
          outputFieldsText:
            "result（完整带货脚本全文，字符串）、opening（开场话术）、demo（演示步骤）、comparison（对比说明）、closing（促单话术）、selling_points（产品卖点数组）",
          systemRole: "资深带货脚本策划",
        }),
      };
    case "seeding_article":
      return {
        content: promptSkill(manifest, {
          inputs: [
            { key: "source", description: "原文/链接/文件或商品素材", ui: "textarea" },
            { key: "content", description: optionalNote("补充说明"), ui: "textarea" },
            { key: "settings", description: optionalNote("文章设置：文章类型、发布平台、篇幅等"), ui: "textarea" },
          ],
          inputLines: [
            "素材来源：{{source}}",
            "补充说明：{{content}}",
            "文章设置：{{settings}}",
          ],
          outputProperties: {
            title: TEXT,
            article: TEXT,
            summary: TEXT,
            selling_points: LIST,
            hashtags: LIST,
            style: TEXT,
            risks: LIST,
          },
          requiredOutputs: ["title", "article"],
          outputFieldsText:
            "title（吸引但不过度夸张的标题）、article（种草文章正文）、summary（一句话概述）、selling_points（卖点拆解数组）、hashtags（话题标签数组，每项以#开头）、style（风格说明）、risks（风险提示数组）",
          systemRole: "资深种草内容作者",
        }),
      };
    case "image_swap":
      return {
        content: {
          executorType: "atomic",
          inputSchema: objectSchema(
            {
              item: { type: "string", minLength: 1, description: "服饰图链接（http/https）" },
              reference: { type: "string", minLength: 1, description: "真人参考图链接（http/https）" },
              pose: { type: "string", minLength: 1, description: optionalNote("人物姿势要求") },
              angle: { type: "string", minLength: 1, description: optionalNote("拍摄角度要求") },
              prompt: {
                type: "string",
                minLength: 1,
                description: optionalNote("补充要求"),
                "x-ui": "textarea",
              },
            },
            ["item", "reference", "pose", "angle", "prompt"],
          ),
          outputSchema: asyncOutputSchema(),
          userPromptTemplate: [
            manifest.prompt,
            "人物姿势要求：{{pose}}",
            "拍摄角度要求：{{angle}}",
            "补充要求：{{prompt}}",
          ].join("\n"),
          capabilityBindings: {
            image: {
              capability: "image.generate",
              referenceUrls: ["{{item}}", "{{reference}}"],
            },
          },
        },
      };
    case "item_replace":
      return {
        content: {
          executorType: "atomic",
          inputSchema: objectSchema(
            {
              item: { type: "string", minLength: 1, description: "物品图链接（http/https）" },
              reference: { type: "string", minLength: 1, description: "参考图链接（http/https）" },
              prompt: {
                type: "string",
                minLength: 1,
                description: optionalNote("补充要求"),
                "x-ui": "textarea",
              },
            },
            ["item", "reference", "prompt"],
          ),
          outputSchema: asyncOutputSchema(),
          userPromptTemplate: [manifest.prompt, "补充要求：{{prompt}}"].join("\n"),
          capabilityBindings: {
            image: {
              capability: "image.generate",
              referenceUrls: ["{{item}}", "{{reference}}"],
            },
          },
        },
      };
    case "ecom_gallery":
      return {
        content: {
          executorType: "atomic",
          inputSchema: objectSchema(
            {
              images: { type: "string", minLength: 1, description: "商品图链接（http/https）" },
              style: {
                type: "string",
                minLength: 1,
                description: "带货平台或画面风格（如：小红书、抖音、淘宝）",
              },
              prompt: {
                type: "string",
                minLength: 1,
                description: optionalNote("补充要求"),
                "x-ui": "textarea",
              },
            },
            ["images", "style", "prompt"],
          ),
          outputSchema: asyncOutputSchema(),
          userPromptTemplate: [
            "基于上传的商品图，生成适合「{{style}}」平台的带货图片：贴合该平台的视觉调性与画面风格，突出商品主体与真实质感，构图干净、光线通透，背景与商品调性一致。保持商品外观、颜色、材质、logo 与细节与上传图一致，不要添加不存在的文字、价格或品牌标识，图片内不要出现乱码文字。",
            "补充要求：{{prompt}}",
          ].join("\n"),
          capabilityBindings: {
            image: {
              capability: "image.generate",
              referenceUrls: ["{{images}}"],
            },
          },
        },
      };
    default:
      throw new Error(`能力注册表中的 ${manifest.kind}:${manifest.id} 缺少预设技能定义`);
  }
}

function templateStringsOf(content: SkillVersionContent): string[] {
  const templates = [String(content.systemPrompt ?? ""), String(content.userPromptTemplate ?? "")];
  const bindings = content.capabilityBindings;
  if (bindings && typeof bindings === "object" && !Array.isArray(bindings)) {
    for (const raw of Object.values(bindings as Record<string, unknown>)) {
      const binding =
        raw && typeof raw === "object" && !Array.isArray(raw)
          ? (raw as Record<string, unknown>)
          : {};
      if (Array.isArray(binding.referenceUrls)) {
        for (const item of binding.referenceUrls) {
          if (typeof item === "string") templates.push(item);
        }
      }
      if (binding.options && typeof binding.options === "object" && !Array.isArray(binding.options)) {
        for (const value of Object.values(binding.options as Record<string, unknown>)) {
          if (typeof value === "string") templates.push(value);
        }
      }
    }
  }
  return templates;
}

function assertDeclaredInputs(slug: string, content: SkillVersionContent): void {
  const schema =
    content.inputSchema && typeof content.inputSchema === "object"
      ? (content.inputSchema as Record<string, unknown>)
      : {};
  const properties =
    schema.properties && typeof schema.properties === "object"
      ? (schema.properties as Record<string, unknown>)
      : {};
  for (const template of templateStringsOf(content)) {
    for (const match of template.matchAll(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g)) {
      const name = match[1] ?? "";
      if (!Object.prototype.hasOwnProperty.call(properties, name)) {
        throw new Error(`预设技能 ${slug} 的模板引用了未声明输入 ${name}`);
      }
    }
    for (const match of template.matchAll(/\{\{[^}]+\}\}/g)) {
      if (!/^\{\{\s*[a-zA-Z_][a-zA-Z0-9_]*\s*\}\}$/.test(match[0])) {
        throw new Error(`预设技能 ${slug} 含不支持的模板语法 ${match[0]}`);
      }
    }
  }
  if (Array.isArray(schema.required)) {
    for (const key of schema.required) {
      if (typeof key !== "string" || !Object.prototype.hasOwnProperty.call(properties, key)) {
        throw new Error(`预设技能 ${slug} 的必填输入 ${String(key)} 未声明`);
      }
    }
  }
}

function buildPresetDefinitions(): PresetSkillDefinition[] {
  const definitions: PresetSkillDefinition[] = [];
  const seen = new Set<string>();
  for (const manifest of BUILTIN_MANIFESTS) {
    const slug = `preset_${manifest.id}`;
    if (seen.has(slug)) throw new Error(`预设技能 slug 重复：${slug}`);
    seen.add(slug);
    const blueprint = blueprintFor(manifest);
    assertDeclaredInputs(slug, blueprint.content);
    definitions.push({
      slug,
      name: manifest.name,
      category: PRESET_SKILL_CATEGORY,
      description: manifest.description,
      capabilityKind: manifest.kind,
      capabilityId: manifest.id,
      content: { ...blueprint.content, billingKey: manifest.id },
    });
  }
  return definitions;
}

export const SKILL_PRESETS: PresetSkillDefinition[] = buildPresetDefinitions();

/**
 * 按能力注册表补齐缺失的预设技能并发布；已存在的同 slug 技能保持原样，不覆盖用户改动。
 */
export async function ensurePresetSkills(adminId: string): Promise<PresetSkillSeedResult> {
  const existingBySlug = await getSkillsWithActiveVersionsBySlugs(
    SKILL_PRESETS.map((preset) => preset.slug),
  );
  const items: PresetSkillSeedItem[] = [];
  for (const preset of SKILL_PRESETS) {
    const existing = existingBySlug.get(preset.slug);
    if (existing) {
      items.push({
        slug: preset.slug,
        name: existing.skill.name,
        status: "existed",
        skillId: existing.skill.id,
        version: existing.version?.version ?? existing.skill.activeVersion,
      });
      continue;
    }
    const created = await createSkill({
      slug: preset.slug,
      name: preset.name,
      category: preset.category,
      description: preset.description,
      createdBy: adminId,
      content: preset.content,
    });
    const published = await publishSkillVersion(created.skill.id, 1, adminId);
    items.push({
      slug: preset.slug,
      name: preset.name,
      status: "created",
      skillId: created.skill.id,
      version: published.version.version,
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
