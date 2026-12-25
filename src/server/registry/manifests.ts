import {
  validateManifestList,
  type CapabilityField,
  type CapabilityManifest,
} from "@/lib/capability-manifest";

const SOURCE_OUTPUT: CapabilityField[] = [
  { key: "content", label: "结构化结果", type: "string", required: true },
];

function videoReverse(
  id: string,
  name: string,
  prompt: string,
  description: string,
  handlerCategory = "video_reverse",
): CapabilityManifest {
  return {
    id,
    kind: "operation",
    version: "1.0.0",
    name,
    category: handlerCategory,
    description,
    inputs: [
      { key: "source", label: "视频链接或文件", type: "string", required: true },
      { key: "platform", label: "发布平台", type: "string" },
      { key: "content", label: "补充说明", type: "string" },
    ],
    outputs: SOURCE_OUTPUT,
    executor: { kind: "builtin", handler: `reverse.${id}` },
    model: { capability: "text.generate", scene: "copy_generate" },
    prompt,
    pricing: { mode: "points", tool: "video_script_reverse", defaultPoints: 20 },
    status: "active",
  };
}

export const OPERATION_MANIFESTS: CapabilityManifest[] = [
  videoReverse(
    "video_script_reverse",
    "视频文案提取",
    "请按「开场钩子 / 产品露出 / 使用演示 / 卖点强化 / 行动号召」输出分场脚本，并标注每段时长与口播文案。",
    "根据视频链接或文件还原分场脚本、时长与口播文案。",
  ),
  videoReverse(
    "talking_video_reverse",
    "口播视频反推",
    "请还原口播节奏、停顿与语气，输出逐句口播稿与镜头建议。",
    "还原口播节奏、停顿与语气，输出逐句口播稿与镜头建议。",
  ),
  videoReverse(
    "dance_action_reverse",
    "舞蹈动作反推",
    "请拆解动作节拍、身体姿态、镜头切换与音乐卡点。",
    "拆解舞蹈动作节拍、身体姿态、镜头切换与音乐卡点。",
  ),
  videoReverse(
    "drama_script_reverse",
    "短剧脚本反推",
    "请提炼人物关系、冲突推进、反转节点与台词。",
    "提炼短剧人物关系、冲突推进、反转节点与台词。",
  ),
  videoReverse(
    "commerce_video_reverse",
    "带货视频反推",
    "请拆解产品卖点、演示步骤、信任背书与转化话术。",
    "拆解带货视频的卖点、演示步骤、信任背书与转化话术。",
  ),
  {
    id: "image_prompt",
    kind: "operation",
    version: "1.0.0",
    name: "图片提示词反推",
    category: "image_reverse",
    description: "分析图片主题、主体、构图、风格与光线，输出可直接复用的相似图片提示词。",
    inputs: [
      { key: "source", label: "图片链接或文件", type: "string", required: true },
      { key: "content", label: "补充说明", type: "string" },
    ],
    outputs: SOURCE_OUTPUT,
    executor: { kind: "builtin", handler: "reverse.image_prompt" },
    model: { capability: "vision.analyze", scene: "vision_analyze" },
    prompt:
      "请分析图片的主题、主体、构图、风格与光线，并输出可直接复用的相似图片提示词；不需要分镜或镜头脚本。",
    pricing: { mode: "points", tool: "image_prompt", defaultPoints: 4 },
    status: "active",
  },
  {
    id: "video_prompt",
    kind: "operation",
    version: "1.0.0",
    name: "视频提示词反推",
    category: "video_reverse",
    description: "拆解视频镜头语言、节奏与画风，按镜头顺序输出可直接复用的分镜提示词。",
    inputs: [
      { key: "source", label: "视频链接或文件", type: "string", required: true },
      { key: "content", label: "补充说明", type: "string" },
    ],
    outputs: SOURCE_OUTPUT,
    executor: { kind: "builtin", handler: "reverse.video_prompt" },
    model: { capability: "text.generate", scene: "copy_generate" },
    prompt: "请拆解视频的镜头语言、节奏与画风，并按镜头顺序输出可直接复用的分镜提示词。",
    pricing: { mode: "points", tool: "video_prompt", defaultPoints: 8 },
    status: "active",
  },
  {
    id: "audio_extract",
    kind: "operation",
    version: "1.0.0",
    name: "音频转文案",
    category: "audio",
    description: "转写音频内容并整理为保留语气词的口播文案。",
    inputs: [
      { key: "source", label: "音频链接或文件", type: "string", required: true },
      { key: "content", label: "补充说明", type: "string" },
    ],
    outputs: SOURCE_OUTPUT,
    executor: { kind: "builtin", handler: "reverse.audio_extract" },
    model: { capability: "asr.transcribe", scene: "asr_transcribe" },
    prompt: "请将音频内容整理为口播文案，保留语气词并按段落输出。",
    pricing: { mode: "points", tool: "audio_extract", defaultPoints: 4 },
    status: "active",
  },
  {
    id: "rewrite",
    kind: "operation",
    version: "1.0.0",
    name: "文案改写",
    category: "text",
    description: "在保留核心卖点的前提下重写文案，输出多个风格版本。",
    inputs: [
      { key: "source", label: "原文/链接/文件", type: "string", required: true },
      { key: "content", label: "补充说明", type: "string" },
    ],
    outputs: SOURCE_OUTPUT,
    executor: { kind: "builtin", handler: "reverse.rewrite" },
    model: { capability: "text.generate", scene: "copy_generate" },
    prompt: "请在保留核心卖点的前提下重写文案，输出 3 个不同风格的版本。",
    pricing: { mode: "points", tool: "rewrite", defaultPoints: 6 },
    status: "active",
  },
  {
    id: "commerce_script",
    kind: "operation",
    version: "1.0.0",
    name: "带货脚本生成",
    category: "text",
    description: "围绕产品卖点生成开场、演示、对比、促单四段带货脚本。",
    inputs: [
      { key: "source", label: "原文/链接/文件", type: "string", required: true },
      { key: "platform", label: "发布平台", type: "string" },
      { key: "content", label: "补充说明", type: "string" },
    ],
    outputs: SOURCE_OUTPUT,
    executor: { kind: "builtin", handler: "reverse.commerce_script" },
    model: { capability: "text.generate", scene: "copy_generate" },
    prompt: "请围绕产品卖点生成带货脚本，包含开场、演示、对比、促单四段。",
    pricing: { mode: "points", tool: "commerce_script", defaultPoints: 8 },
    status: "active",
  },
  {
    id: "seeding_article",
    kind: "operation",
    version: "1.0.0",
    name: "AI种草文章",
    category: "text",
    description: "按文章类型、发布平台与篇幅生成真实体验感的种草文章。",
    inputs: [
      { key: "source", label: "原文/链接/文件", type: "string", required: true },
      { key: "content", label: "补充说明", type: "string" },
      { key: "settings", label: "文章设置", type: "string" },
    ],
    outputs: SOURCE_OUTPUT,
    executor: { kind: "builtin", handler: "reverse.seeding_article" },
    model: { capability: "text.generate", scene: "copy_generate" },
    prompt:
      "请写一篇真实体验感的种草文章：标题吸引但不过度夸张，包含痛点引入、使用体验、卖点拆解、使用场景、行动引导与话题标签，语言自然口语化。",
    pricing: { mode: "points", tool: "seeding_article", defaultPoints: 8 },
    status: "active",
  },
];

export const COMPOSE_MANIFESTS: CapabilityManifest[] = [
  {
    id: "image_swap",
    kind: "compose_mode",
    version: "1.0.0",
    name: "AI一键换装",
    category: "image_compose",
    description: "双图合成：把参考人物身上的同类服饰替换为物品图中的服饰。",
    inputs: [
      { key: "item", label: "服饰图", type: "file", required: true },
      { key: "reference", label: "真人参考图", type: "file", required: true },
      { key: "pose", label: "人物姿势", type: "enum" },
      { key: "angle", label: "拍摄角度", type: "enum" },
      { key: "prompt", label: "补充要求", type: "string" },
    ],
    outputs: [{ key: "image", label: "合成图片", type: "string", required: true }],
    executor: { kind: "builtin", handler: "compose.image_swap" },
    model: { capability: "image.generate", scene: "image_generate", note: "先做双图视觉识别" },
    prompt:
      "以参考图中的真人为底图，把人物身上当前的同类服饰替换为物品图中的服饰。严格要求：保留人物的脸部、发型、肤色、身材比例、姿势与背景不变；服装的版型、颜色、图案、面料与细节和物品图完全一致；边缘贴合自然，褶皱、垂坠感与光影真实，商业摄影质感。不要改变人物身份，不要新增或删除其他物品。",
    pricing: { mode: "points", tool: "image_swap", defaultPoints: 10 },
    status: "active",
  },
  {
    id: "item_replace",
    kind: "compose_mode",
    version: "1.0.0",
    name: "AI物品替换",
    category: "image_compose",
    description: "双图合成：只把参考图中的同类物品替换为物品图中的物品。",
    inputs: [
      { key: "item", label: "物品图", type: "file", required: true },
      { key: "reference", label: "参考图", type: "file", required: true },
      { key: "prompt", label: "补充要求", type: "string" },
    ],
    outputs: [{ key: "image", label: "合成图片", type: "string", required: true }],
    executor: { kind: "builtin", handler: "compose.item_replace" },
    model: { capability: "image.generate", scene: "image_generate", note: "先做双图视觉识别" },
    prompt:
      "以参考图为底图，识别其中与物品图属于同一类别的物品，并将该物品替换为物品图中的物品。严格要求：只替换同类物品，其他人物、场景、构图、光线与镜头保持不变；替换后的物品比例、透视、角度、材质与颜色与物品图一致，接触阴影自然，画面真实可信。不要出现重复物品或多余的同类物体。",
    pricing: { mode: "points", tool: "item_replace", defaultPoints: 10 },
    status: "active",
  },
  {
    id: "ecom_gallery",
    kind: "compose_mode",
    version: "1.0.0",
    name: "AI图文带货（快速单图）",
    category: "image_compose",
    description: "按带货平台画面风格，基于商品图生成单张带货图片。",
    inputs: [
      { key: "images", label: "商品图", type: "file", required: true },
      { key: "style", label: "带货平台", type: "enum" },
      { key: "prompt", label: "补充要求", type: "string" },
    ],
    outputs: [{ key: "image", label: "带货图片", type: "string", required: true }],
    executor: { kind: "builtin", handler: "compose.ecom_gallery" },
    model: { capability: "image.generate", scene: "image_generate", note: "先做商品图视觉识别" },
    prompt:
      "基于上传的商品图生成适合「{{platform_label}}」的带货图片：{{platform_visual}}。突出商品主体与真实质感，构图干净、光线通透，背景与商品调性一致。保持商品外观、颜色、材质、logo 与细节与上传图一致，不要添加不存在的文字、价格或品牌标识，图片内不要出现乱码文字。",
    pricing: { mode: "points", tool: "ecom_gallery", defaultPoints: 12 },
    status: "active",
  },
];

export const BUILTIN_MANIFESTS: CapabilityManifest[] = validateManifestList([
  ...OPERATION_MANIFESTS,
  ...COMPOSE_MANIFESTS,
]);

const OPERATION_MAP = new Map(OPERATION_MANIFESTS.map((item) => [item.id, item]));
const COMPOSE_MAP = new Map(COMPOSE_MANIFESTS.map((item) => [item.id, item]));
const BUILTIN_MAP = new Map(BUILTIN_MANIFESTS.map((item) => [`${item.kind}:${item.id}`, item]));

export function getOperationManifest(id: string): CapabilityManifest | null {
  return OPERATION_MAP.get(id.trim()) ?? null;
}

export function getComposeManifest(mode: string): CapabilityManifest | null {
  return COMPOSE_MAP.get(mode.trim()) ?? null;
}

export function getBuiltinManifest(kind: string, id: string): CapabilityManifest | null {
  return BUILTIN_MAP.get(`${kind}:${id.trim()}`) ?? null;
}

export function listBuiltinManifests(): CapabilityManifest[] {
  return BUILTIN_MANIFESTS;
}
