import { WORKFLOW_NODE_SPECS, type WorkflowNodeType } from "@/lib/workflow";

/**
 * 流程级技能（recipes）
 *
 * 只用于“多个节点配合才能完成”的流程：电商图 + 详情页、人物/商品/场景替换、
 * 爆款视频复刻、图文带货。
 *
 * 单节点的反推、识别、出图不属于技能，直接使用对应节点或工具即可。
 */

export type RecipeNode = {
  ref: string;
  type: WorkflowNodeType;
  title: string;
  content?: string;
  meta?: Record<string, unknown>;
  /** 相对流程左上角的偏移，布局时自动按节点尺寸排布 */
  x: number;
  y: number;
};

export type RecipeEdge = {
  source: string;
  target: string;
  source_handle?: string;
};

export type WorkflowRecipe = {
  id: string;
  title: string;
  summary: string;
  /** 在助理里作为快捷指令展示 */
  prompt: string;
  keywords: string[];
  note?: string;
  nodes: RecipeNode[];
  edges: RecipeEdge[];
};

export type RecipePlanNode = RecipeNode & {
  width: number;
  height: number;
};

export type RecipePlan = {
  id: string;
  title: string;
  note?: string;
  nodes: RecipePlanNode[];
  edges: RecipeEdge[];
};

export const WORKFLOW_RECIPES: WorkflowRecipe[] = [
  {
    id: "ecom_listing",
    title: "电商图 + 详情页",
    summary: "商品图识别卖点 → 策划主图与详情页 → 批量出图 → 预览下载",
    prompt:
      "帮我搭一套「电商图 + 详情页」流程：上传商品图后识别卖点，生成主图和详情页画面，并输出详情页文案。",
    keywords: ["详情页", "电商图", "主图", "商品图", "listing", "卖点"],
    note: "出图前请确认图片模型已配置；详情页分屏数量可在“详情页画面”节点里调整。",
    nodes: [
      {
        ref: "product",
        type: "upload_image",
        title: "商品原图",
        x: 0,
        y: 0,
      },
      {
        ref: "insight",
        type: "image_understand",
        title: "识别商品卖点",
        content:
          "识别商品主体、材质、颜色、核心卖点、适用人群与使用场景，并给出可用于商业摄影的画面建议。",
        x: 340,
        y: 0,
      },
      {
        ref: "planner",
        type: "llm_text",
        title: "策划主图与详情页",
        content:
          "根据上游商品识别结果，输出：1）电商主图提示词（英文，包含主体/场景/构图/光线/材质）；2）详情页 3-5 屏方案，每屏包含标题、卖点、画面提示词；3）平台合规提醒。不要编造商品参数。",
        meta: {
          system_prompt:
            "你是资深电商视觉策划与详情页编导。只基于上游识别结果工作，不虚构参数；输出要能直接交给出图节点使用。",
          temperature: 0.6,
        },
        x: 700,
        y: 0,
      },
      {
        ref: "hero",
        type: "image_generate",
        title: "电商主图",
        content:
          "基于上游商品识别与策划结果，生成一张电商主图：商品居中、干净背景、商业摄影质感，突出材质与核心卖点，高细节，无文字水印。",
        meta: { aspect_ratio: "1:1", resolution: "2k", count: 1 },
        x: 1060,
        y: -140,
      },
      {
        ref: "detail",
        type: "image_generate",
        title: "详情页画面",
        content:
          "基于上游策划结果，生成详情页场景画面：真实使用场景，突出商品卖点，商业摄影质感，竖版构图，高细节，无文字水印。",
        meta: { aspect_ratio: "3:4", resolution: "2k", count: 3 },
        x: 1060,
        y: 260,
      },
      {
        ref: "copy",
        type: "text_preview",
        title: "详情页文案",
        x: 1420,
        y: -140,
      },
      {
        ref: "preview",
        type: "images_preview",
        title: "成品预览",
        x: 1420,
        y: 260,
      },
      {
        ref: "download",
        type: "images_download",
        title: "批量下载",
        x: 1780,
        y: 260,
      },
    ],
    edges: [
      { source: "product", target: "insight" },
      { source: "insight", target: "planner" },
      { source: "planner", target: "hero" },
      { source: "planner", target: "detail" },
      { source: "product", target: "hero" },
      { source: "product", target: "detail" },
      { source: "planner", target: "copy" },
      { source: "hero", target: "preview" },
      { source: "detail", target: "preview" },
      { source: "hero", target: "download" },
      { source: "detail", target: "download" },
    ],
  },
  {
    id: "model_swap",
    title: "人物替换",
    summary: "原图 + 人物参考 → 保持姿势与场景替换人物 → 预览下载",
    prompt: "帮我搭一套「人物替换」流程：保留原图场景和姿势，把人物换成我提供的参考人物。",
    keywords: ["人物替换", "换人", "模特", "人物", "face swap", "换脸"],
    note: "上传的参考人物越清晰、正面越好；替换要求可以按需补充年龄、妆发和服装限制。",
    nodes: [
      {
        ref: "scene",
        type: "upload_image",
        title: "原图 / 场景",
        x: 0,
        y: 0,
      },
      {
        ref: "person",
        type: "upload_image",
        title: "人物参考",
        x: 0,
        y: 300,
      },
      {
        ref: "prompt",
        type: "prompt",
        title: "替换要求",
        content:
          "将原图中的人物替换为参考图中的人物。保持原图姿势、服装结构、镜头透视、光线和背景不变；面部自然、肤色一致、边缘干净，不改变商品与场景，商业摄影质感。",
        x: 340,
        y: 80,
      },
      {
        ref: "result",
        type: "image_generate",
        title: "人物替换结果",
        content:
          "按上游替换要求，把参考人物自然融合进原图场景：姿势与构图保持不变，光影方向一致，面部和手部结构正确，细节真实。",
        meta: { aspect_ratio: "3:4", resolution: "2k", count: 1 },
        x: 700,
        y: 80,
      },
      {
        ref: "preview",
        type: "image_preview",
        title: "效果预览",
        x: 1060,
        y: 0,
      },
      {
        ref: "download",
        type: "image_download",
        title: "下载成品",
        x: 1060,
        y: 340,
      },
    ],
    edges: [
      { source: "scene", target: "result" },
      { source: "person", target: "result" },
      { source: "prompt", target: "result" },
      { source: "result", target: "preview" },
      { source: "result", target: "download" },
    ],
  },
  {
    id: "item_swap",
    title: "商品替换",
    summary: "场景原图 + 商品参考 → 保持场景替换商品 → 预览下载",
    prompt: "帮我搭一套「商品替换」流程：保留原图场景和构图，把商品换成我提供的参考商品。",
    keywords: ["商品替换", "换商品", "产品替换", "商品", "product swap"],
    note: "商品 logo、包装文字容易失真，建议出图后放大检查；必要时降低重绘幅度或补充正面参考图。",
    nodes: [
      {
        ref: "scene",
        type: "upload_image",
        title: "原图 / 场景",
        x: 0,
        y: 0,
      },
      {
        ref: "product",
        type: "upload_image",
        title: "商品参考",
        x: 0,
        y: 300,
      },
      {
        ref: "prompt",
        type: "prompt",
        title: "替换要求",
        content:
          "把原图中的商品替换为参考图中的商品。保持商品外观、logo、包装文字、颜色和比例不变；匹配原图透视、光影、材质反射与阴影，不改变人物和背景，商业摄影质感。",
        x: 340,
        y: 80,
      },
      {
        ref: "result",
        type: "image_generate",
        title: "商品替换结果",
        content:
          "按上游替换要求，将参考商品自然放入原图场景：透视与比例正确，光影匹配，logo 与包装文字清晰不变形，边缘干净。",
        meta: { aspect_ratio: "3:4", resolution: "2k", count: 1 },
        x: 700,
        y: 80,
      },
      {
        ref: "preview",
        type: "image_preview",
        title: "效果预览",
        x: 1060,
        y: 0,
      },
      {
        ref: "download",
        type: "image_download",
        title: "下载成品",
        x: 1060,
        y: 340,
      },
    ],
    edges: [
      { source: "scene", target: "result" },
      { source: "product", target: "result" },
      { source: "prompt", target: "result" },
      { source: "result", target: "preview" },
      { source: "result", target: "download" },
    ],
  },
  {
    id: "scene_swap",
    title: "场景替换",
    summary: "商品原图 + 场景参考 → 保持商品外观换场景 → 预览下载",
    prompt: "帮我搭一套「场景替换」流程：保持商品外观不变，把商品放进我提供的场景里。",
    keywords: ["场景替换", "换场景", "背景替换", "场景", "scene swap"],
    note: "场景参考图建议包含完整的地面/台面与光源方向，融合会更自然。",
    nodes: [
      {
        ref: "product",
        type: "upload_image",
        title: "商品原图",
        x: 0,
        y: 0,
      },
      {
        ref: "scene",
        type: "upload_image",
        title: "场景参考",
        x: 0,
        y: 300,
      },
      {
        ref: "prompt",
        type: "prompt",
        title: "替换要求",
        content:
          "把商品原图中的商品放入参考场景中。保持商品外观、logo、颜色、材质和比例不变；匹配场景透视、光源方向、色温与阴影，落地自然，不改变商品本身，商业摄影质感。",
        x: 340,
        y: 80,
      },
      {
        ref: "result",
        type: "image_generate",
        title: "场景替换结果",
        content:
          "按上游替换要求，将商品自然放入参考场景：透视与比例正确，光影方向一致，阴影落地真实，商品细节清晰不变形。",
        meta: { aspect_ratio: "3:4", resolution: "2k", count: 1 },
        x: 700,
        y: 80,
      },
      {
        ref: "preview",
        type: "image_preview",
        title: "效果预览",
        x: 1060,
        y: 0,
      },
      {
        ref: "download",
        type: "image_download",
        title: "下载成品",
        x: 1060,
        y: 340,
      },
    ],
    edges: [
      { source: "product", target: "result" },
      { source: "scene", target: "result" },
      { source: "prompt", target: "result" },
      { source: "result", target: "preview" },
      { source: "result", target: "download" },
    ],
  },
  {
    id: "viral_video",
    title: "爆款视频复刻",
    summary: "参考视频 + 复刻脚本 + 商品参考 → 生成竖版带货视频 → 预览下载",
    prompt:
      "帮我搭一套「爆款视频复刻」流程：我先把爆款视频解析出的脚本放进提示词节点，再结合商品参考生成新视频。",
    keywords: ["视频复刻", "爆款", "复刻", "带货视频", "视频", "viral video"],
    note: "画布暂不直接解析视频内容。请先用「爆款复刻」工具反推出画面描述、镜头节奏和口播文案，再粘贴到“复刻脚本”节点。生成前记得在视频节点选择模型。",
    nodes: [
      {
        ref: "source",
        type: "upload_video",
        title: "参考视频（先用爆款复刻解析）",
        x: 0,
        y: 0,
      },
      {
        ref: "script",
        type: "prompt",
        title: "复刻脚本 / 提示词",
        content:
          "【把「爆款复刻」工具解析出的画面描述、镜头节奏、口播文案粘贴到这里】\n镜头 1：\n镜头 2：\n镜头 3：",
        x: 360,
        y: 0,
      },
      {
        ref: "reference",
        type: "upload_image",
        title: "商品 / 人物参考",
        x: 0,
        y: 320,
      },
      {
        ref: "video",
        type: "video_generate",
        title: "复刻视频（选择视频模型）",
        content:
          "按上游复刻脚本生成竖版带货视频：镜头节奏参考脚本，商品主体清晰，真实光影，稳定运镜，画面干净，无字幕水印。",
        meta: { aspect_ratio: "9:16", duration: 5, resolution: "720p", provider: "" },
        x: 740,
        y: 120,
      },
      {
        ref: "preview",
        type: "video_preview",
        title: "视频预览",
        x: 1100,
        y: 120,
      },
      {
        ref: "download",
        type: "video_download",
        title: "下载视频",
        x: 1100,
        y: 460,
      },
    ],
    edges: [
      { source: "script", target: "video" },
      { source: "reference", target: "video" },
      { source: "video", target: "preview" },
      { source: "video", target: "download" },
    ],
  },
  {
    id: "social_post",
    title: "图文带货",
    summary: "商品图识别卖点 → 生成标签文案与配图 → 预览",
    prompt: "帮我搭一套「图文带货」流程：识别商品卖点，生成平台文案和配图。",
    keywords: ["图文", "带货", "小红书", "种草", "笔记", "文案"],
    note: "文案节点默认按小红书/抖音口吻生成，可在系统提示里切换平台风格。",
    nodes: [
      {
        ref: "product",
        type: "upload_image",
        title: "商品图",
        x: 0,
        y: 0,
      },
      {
        ref: "insight",
        type: "image_understand",
        title: "识别卖点",
        content: "识别商品主体、材质、颜色、核心卖点、适用人群和使用场景。",
        x: 340,
        y: 0,
      },
      {
        ref: "copy",
        type: "llm_text",
        title: "图文带货文案",
        content:
          "根据上游商品识别结果，生成一套图文带货文案：3 个标题、正文、口播版、5 个话题标签、配图建议。语言自然，不夸大功效，不虚构参数。",
        meta: {
          system_prompt:
            "你是小红书/抖音图文带货编导。输出可直接发布的中文文案，口语化、有场景感，避免绝对化用语。",
          temperature: 0.7,
        },
        x: 700,
        y: 0,
      },
      {
        ref: "previewText",
        type: "text_preview",
        title: "文案预览",
        x: 1060,
        y: -120,
      },
      {
        ref: "images",
        type: "image_generate",
        title: "配图生成",
        content:
          "根据上游文案与商品识别结果，生成适合图文笔记的配图：真实生活场景，商品主体清晰，色调统一，竖版构图，高细节，无文字水印。",
        meta: { aspect_ratio: "3:4", resolution: "2k", count: 3 },
        x: 1060,
        y: 240,
      },
      {
        ref: "previewImages",
        type: "images_preview",
        title: "配图预览",
        x: 1420,
        y: 240,
      },
    ],
    edges: [
      { source: "product", target: "insight" },
      { source: "insight", target: "copy" },
      { source: "copy", target: "previewText" },
      { source: "copy", target: "images" },
      { source: "product", target: "images" },
      { source: "images", target: "previewImages" },
    ],
  },
];

export function recipeById(id: string): WorkflowRecipe | null {
  return WORKFLOW_RECIPES.find((recipe) => recipe.id === id) ?? null;
}

/** 按关键词匹配流程，命中最多的优先。 */
export function matchRecipe(text: string): WorkflowRecipe | null {
  const source = text.toLowerCase();
  let best: { recipe: WorkflowRecipe; score: number } | null = null;
  for (const recipe of WORKFLOW_RECIPES) {
    const score = recipe.keywords.reduce(
      (sum, keyword) => (source.includes(keyword.toLowerCase()) ? sum + keyword.length : sum),
      0,
    );
    if (score > 0 && (!best || score > best.score)) best = { recipe, score };
  }
  return best?.recipe ?? null;
}

export function buildRecipePlan(id: string, origin: { x: number; y: number }): RecipePlan | null {
  const recipe = recipeById(id);
  if (!recipe) return null;
  return {
    id: recipe.id,
    title: recipe.title,
    note: recipe.note,
    nodes: recipe.nodes.map((node) => {
      const spec = WORKFLOW_NODE_SPECS[node.type];
      return {
        ...node,
        width: spec.width,
        height: spec.height,
        x: Math.max(0, Math.round(origin.x + node.x)),
        y: Math.max(0, Math.round(origin.y + node.y)),
      };
    }),
    edges: recipe.edges.map((edge) => ({ ...edge })),
  };
}
