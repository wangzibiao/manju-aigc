export type WorkflowNodeGroup = "input" | "tool" | "text" | "image" | "video" | "output";

export type WorkflowNodeType =
  | "upload_image"
  | "upload_images"
  | "upload_video"
  | "prompt"
  | "condition"
  | "field_extract"
  | "image_crop"
  | "format_convert"
  | "size_adjust"
  | "loop"
  | "llm_text"
  | "text_join"
  | "image_understand"
  | "image_generate"
  | "video_generate"
  | "text_preview"
  | "image_preview"
  | "image_download"
  | "images_preview"
  | "images_download"
  | "video_preview"
  | "video_download";

export type WorkflowNodeSpec = {
  type: WorkflowNodeType;
  group: WorkflowNodeGroup;
  label: string;
  description: string;
  width: number;
  height: number;
  /** 运行时会真正执行的节点 */
  executable: boolean;
  /** 只做展示/下载，不产生新数据 */
  output: boolean;
};

const spec = (
  type: WorkflowNodeType,
  group: WorkflowNodeGroup,
  label: string,
  description: string,
  width: number,
  height: number,
  executable = true,
): WorkflowNodeSpec => ({
  type,
  group,
  label,
  description,
  width,
  height,
  executable,
  output: group === "output",
});

export const WORKFLOW_NODE_SPECS: Record<WorkflowNodeType, WorkflowNodeSpec> = {
  upload_image: spec("upload_image", "input", "上传图片", "选择一张本地图片作为输入", 280, 250, false),
  upload_images: spec("upload_images", "input", "多图上传", "一次上传多张参考图", 300, 280, false),
  upload_video: spec("upload_video", "input", "上传视频", "上传视频作为输入素材", 300, 250, false),
  prompt: spec("prompt", "input", "提示词", "手动编写提示词，供后续节点调用", 320, 260, false),
  condition: spec("condition", "tool", "判断条件", "按包含/等于/非空等规则判断上游文本", 280, 250),
  field_extract: spec("field_extract", "tool", "字段提取", "从 JSON 或文本中按字段/正则提取内容", 280, 250),
  image_crop: spec("image_crop", "tool", "图片裁切", "按像素区域裁切上游图片", 280, 280),
  format_convert: spec("format_convert", "tool", "格式转换", "把图片转换为 JPG/PNG/WebP", 260, 220),
  size_adjust: spec("size_adjust", "tool", "尺寸调整", "按目标宽高缩放图片", 260, 240),
  loop: spec("loop", "tool", "循环", "把下游节点重复执行 N 次并汇总结果", 260, 220),
  llm_text: spec("llm_text", "text", "大模型文本", "调用文本模型生成或改写内容", 320, 300),
  text_join: spec("text_join", "text", "文本拼接", "把上游多段文本按分隔符拼接", 280, 220),
  image_understand: spec("image_understand", "image", "图片理解", "调用视觉模型解析上游图片", 320, 300),
  image_generate: spec("image_generate", "image", "图片生成", "按提示词与参考图生成图片", 320, 320),
  video_generate: spec("video_generate", "video", "视频生成", "按提示词与参考图生成视频", 320, 320),
  text_preview: spec("text_preview", "output", "文本预览", "预览上游文本结果", 280, 220, false),
  image_preview: spec("image_preview", "output", "单图预览", "预览上游第一张图片", 280, 280, false),
  image_download: spec("image_download", "output", "单图下载", "下载上游第一张图片", 260, 190, false),
  images_preview: spec("images_preview", "output", "多图预览", "预览上游全部图片", 320, 320, false),
  images_download: spec("images_download", "output", "多图下载", "逐张下载上游全部图片", 280, 220, false),
  video_preview: spec("video_preview", "output", "视频预览", "播放上游视频", 320, 300, false),
  video_download: spec("video_download", "output", "视频下载", "下载上游视频", 260, 190, false),
};

export const WORKFLOW_NODE_TYPES = Object.keys(WORKFLOW_NODE_SPECS) as WorkflowNodeType[];

export function isWorkflowNodeType(value: string): value is WorkflowNodeType {
  return Object.prototype.hasOwnProperty.call(WORKFLOW_NODE_SPECS, value);
}

export const WORKFLOW_GROUPS: {
  key: WorkflowNodeGroup;
  label: string;
  accent: string;
  types: WorkflowNodeType[];
}[] = [
  {
    key: "input",
    label: "输入",
    accent: "#155eef",
    types: ["upload_image", "upload_images", "upload_video", "prompt"],
  },
  {
    key: "tool",
    label: "工具",
    accent: "#7a5af8",
    types: ["condition", "field_extract", "image_crop", "format_convert", "size_adjust", "loop"],
  },
  { key: "text", label: "文本", accent: "#0e9384", types: ["llm_text", "text_join"] },
  { key: "image", label: "图片", accent: "#d92d20", types: ["image_understand", "image_generate"] },
  { key: "video", label: "视频", accent: "#b54708", types: ["video_generate"] },
  {
    key: "output",
    label: "输出",
    accent: "#475467",
    types: [
      "text_preview",
      "image_preview",
      "image_download",
      "images_preview",
      "images_download",
      "video_preview",
      "video_download",
    ],
  },
];

/** 历史节点类型，继续兼容旧工作流 */
export const LEGACY_NODE_LABELS: Record<string, string> = {
  image: "参考图片",
  analysis: "图片分析",
  text: "文本笔记",
  generation: "生成结果",
};

export function workflowNodeLabel(type: string): string {
  if (isWorkflowNodeType(type)) return WORKFLOW_NODE_SPECS[type].label;
  return LEGACY_NODE_LABELS[type] || type;
}

export type WorkflowValue = {
  text?: string;
  /** 结构化结果：字段提取、JSON 模式文本模型、图片理解等 */
  json?: unknown;
  images?: string[];
  videos?: string[];
};

export function workflowValueOf(meta: Record<string, unknown> | null | undefined): WorkflowValue {
  const output = meta?.output;
  if (!output || typeof output !== "object" || Array.isArray(output)) return {};
  const record = output as Record<string, unknown>;
  const text = typeof record.text === "string" ? record.text : undefined;
  const images = Array.isArray(record.images)
    ? record.images.filter((item): item is string => typeof item === "string" && item.length > 0)
    : undefined;
  const videos = Array.isArray(record.videos)
    ? record.videos.filter((item): item is string => typeof item === "string" && item.length > 0)
    : undefined;
  const json = record.json === undefined || record.json === null ? undefined : record.json;
  return { text, json, images, videos };
}

export function mergeWorkflowValues(values: WorkflowValue[]): WorkflowValue {
  const texts: string[] = [];
  const images: string[] = [];
  const videos: string[] = [];
  const jsons: unknown[] = [];
  values.forEach((value) => {
    if (value.text) texts.push(value.text);
    value.images?.forEach((url) => images.push(url));
    value.videos?.forEach((url) => videos.push(url));
    if (value.json !== undefined) jsons.push(value.json);
  });
  return {
    text: texts.length ? texts.join("\n") : undefined,
    json: jsons.length === 0 ? undefined : jsons.length === 1 ? jsons[0] : jsons,
    images: images.length ? Array.from(new Set(images)) : undefined,
    videos: videos.length ? Array.from(new Set(videos)) : undefined,
  };
}

export const RUN_STATE_LABELS: Record<string, string> = {
  idle: "未运行",
  queued: "排队中",
  running: "运行中",
  done: "已完成",
  succeeded: "已完成",
  success: "已完成",
  skipped: "已跳过",
  failed: "失败",
  error: "失败",
  expired: "已超时",
  canceled: "已取消",
};
