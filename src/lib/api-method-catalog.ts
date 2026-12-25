export const API_METHOD_BILLING_MODES = [
  "per_call",
  "per_image",
  "per_second",
  "per_minute",
  "per_10k_chars",
  "per_1k_tokens",
  "per_1m_tokens",
] as const;
export type ApiMethodBillingMode = (typeof API_METHOD_BILLING_MODES)[number];

export type ApiMethodBillingModeOption = {
  value: ApiMethodBillingMode;
  label: string;
  unit: string;
  hint: string;
  priceLabel: string;
  supportsResolutionTiers: boolean;
  usesTokenPrices: boolean;
  supportsCachePricing: boolean;
  supportsPeakPricing: boolean;
};

export const API_METHOD_BILLING_MODE_OPTIONS: ApiMethodBillingModeOption[] = [
  {
    value: "per_call",
    label: "按次计费",
    unit: "次",
    hint: "每次成功调用扣固定点数，适合链接解析、固定单价接口。",
    priceLabel: "每次扣点",
    supportsResolutionTiers: false,
    usesTokenPrices: false,
    supportsCachePricing: false,
    supportsPeakPricing: false,
  },
  {
    value: "per_image",
    label: "按张计费",
    unit: "张",
    hint: "按生成图片张数扣点：单次扣点 = 每张扣点 × 张数。",
    priceLabel: "每张扣点",
    supportsResolutionTiers: false,
    usesTokenPrices: false,
    supportsCachePricing: false,
    supportsPeakPricing: false,
  },
  {
    value: "per_second",
    label: "按秒计费",
    unit: "秒",
    hint: "按视频/音频时长扣点：可设置基础每秒扣点与 360P-1080P 分辨率档位每秒扣点。",
    priceLabel: "每秒基础扣点",
    supportsResolutionTiers: true,
    usesTokenPrices: false,
    supportsCachePricing: false,
    supportsPeakPricing: false,
  },
  {
    value: "per_minute",
    label: "按分钟计费",
    unit: "分钟",
    hint: "按音频/视频分钟数扣点。",
    priceLabel: "每分钟扣点",
    supportsResolutionTiers: false,
    usesTokenPrices: false,
    supportsCachePricing: false,
    supportsPeakPricing: false,
  },
  {
    value: "per_10k_chars",
    label: "按万字符计费",
    unit: "万字符",
    hint: "语音合成等按输入字符数扣点：单次扣点 = 每万字符扣点 × 字符数 ÷ 10000。",
    priceLabel: "每万字符扣点",
    supportsResolutionTiers: false,
    usesTokenPrices: false,
    supportsCachePricing: false,
    supportsPeakPricing: false,
  },
  {
    value: "per_1k_tokens",
    label: "按千 Token 计费",
    unit: "千Token",
    hint: "文本/视觉模型按千 Token 扣点：可分别设置输入/输出每千 Token 扣点，未设置时按总 Token × 基础扣点。",
    priceLabel: "每千 Token 基础扣点",
    supportsResolutionTiers: false,
    usesTokenPrices: true,
    supportsCachePricing: false,
    supportsPeakPricing: false,
  },
  {
    value: "per_1m_tokens",
    label: "按百万 Token 计费",
    unit: "百万Token",
    hint: "大模型按百万 Token 报价，支持缓存命中折扣与峰谷时段倍率（如 DeepSeek）。",
    priceLabel: "每百万 Token 基础扣点",
    supportsResolutionTiers: false,
    usesTokenPrices: true,
    supportsCachePricing: true,
    supportsPeakPricing: true,
  },
];

export const API_METHOD_BILLING_MODE_LABELS: Record<ApiMethodBillingMode, string> = {
  per_call: "按次计费",
  per_image: "按张计费",
  per_second: "按秒计费",
  per_minute: "按分钟计费",
  per_10k_chars: "按万字符计费",
  per_1k_tokens: "按千 Token 计费",
  per_1m_tokens: "按百万 Token 计费",
};

export function apiMethodBillingOption(mode: ApiMethodBillingMode): ApiMethodBillingModeOption {
  return (
    API_METHOD_BILLING_MODE_OPTIONS.find((item) => item.value === mode) ??
    API_METHOD_BILLING_MODE_OPTIONS[0]!
  );
}

export function apiMethodBillingUnitFor(mode: ApiMethodBillingMode): string {
  return apiMethodBillingOption(mode).unit;
}

export const API_METHOD_TYPES = [
  "image",
  "video",
  "text",
  "tts",
  "link_parse",
  "vision",
  "asr",
] as const;
export type ApiMethodType = (typeof API_METHOD_TYPES)[number];

/** 非图片/视频方法：同步执行，不进入生成任务队列。 */
export const SYNC_API_METHOD_TYPES: readonly ApiMethodType[] = [
  "text",
  "tts",
  "link_parse",
  "vision",
  "asr",
];

export const API_METHOD_TYPE_LABELS: Record<ApiMethodType, string> = {
  image: "图片",
  video: "视频",
  text: "文本",
  tts: "语音",
  link_parse: "链接解析",
  vision: "视觉理解",
  asr: "音频转写",
};

export const API_METHOD_SCENES: Record<ApiMethodType, readonly string[]> = {
  image: ["image_generate"],
  video: ["video_generate", "video_generate_jimeng"],
  text: ["copy_generate"],
  tts: ["tts_generate"],
  link_parse: ["link_parse"],
  vision: ["vision_analyze"],
  asr: ["asr_transcribe"],
};

export function isSyncApiMethodType(value: unknown): value is ApiMethodType {
  return (
    typeof value === "string" &&
    (SYNC_API_METHOD_TYPES as readonly string[]).includes(value)
  );
}

export function isApiMethodSceneCompatible(type: string, scene: string): boolean {
  if (!isApiMethodType(type)) return false;
  return (API_METHOD_SCENES[type] as readonly string[]).includes(scene.trim());
}

export function apiMethodScenesFor(type: string): readonly string[] {
  return isApiMethodType(type) ? API_METHOD_SCENES[type] : [];
}

export function apiMethodCapabilityFor(type: ApiMethodType): string {
  switch (type) {
    case "image":
      return "image.generate";
    case "video":
      return "video.generate";
    case "text":
      return "text.generate";
    case "tts":
      return "audio.speech";
    case "link_parse":
      return "link.parse";
    case "vision":
      return "vision.analyze";
    case "asr":
      return "audio.transcribe";
  }
}

export type ApiMethodCatalogItem = {
  key: string;
  name: string;
  category: string;
  description: string;
  type: ApiMethodType;
  capability: string;
  defaultPoints: number;
  unit: string;
  sort: number;
  requestSchema: Record<string, unknown>;
  responseSchema: Record<string, unknown>;
  content: string;
};

const TASK_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    task_id: { type: "integer", description: "任务 ID" },
    req_key: { type: "string", description: "接口方法标识" },
    state: { type: "string", description: "queued / running / succeeded / failed / canceled / expired" },
    progress: { type: "integer", description: "进度 0-100" },
    prompt: { type: "string", description: "提交的提示词" },
    assets: { type: "array", description: "生成产物列表，元素含 url / mime / file_name" },
    message: { type: "string", description: "状态说明" },
    error: { type: "string", description: "失败原因" },
    points_charged: { type: "integer", description: "已预扣点数" },
    points_refunded: { type: "integer", description: "失败/取消已退回点数" },
    created_at: { type: "string", description: "创建时间（ISO）" },
    updated_at: { type: "string", description: "更新时间（ISO）" },
    finished_at: { type: "string", description: "结束时间（ISO），未完成为 null" },
  },
};

const SYNC_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    task_id: { type: "integer", description: "调用记录 ID，可用于查询与对账" },
    req_key: { type: "string", description: "接口方法标识" },
    state: { type: "string", description: "succeeded / failed" },
    result: { type: "object", description: "同步调用返回结果，字段随方法类型变化" },
    message: { type: "string", description: "状态说明" },
    error: { type: "string", description: "失败原因" },
    points_charged: { type: "integer", description: "已扣点数" },
    points_refunded: { type: "integer", description: "失败已退回点数" },
    created_at: { type: "string", description: "创建时间（ISO）" },
    updated_at: { type: "string", description: "更新时间（ISO）" },
    finished_at: { type: "string", description: "结束时间（ISO）" },
  },
};

export function defaultApiMethodResponseSchema(type: ApiMethodType): Record<string, unknown> {
  return type === "image" || type === "video" ? TASK_RESPONSE_SCHEMA : SYNC_RESPONSE_SCHEMA;
}

export function defaultApiMethodRequestSchema(type: ApiMethodType): Record<string, unknown> {
  switch (type) {
    case "image":
      return {
        type: "object",
        required: ["prompt"],
        properties: {
          prompt: { type: "string" },
          negative_prompt: { type: "string" },
          aspect_ratio: { type: "string" },
          resolution: { type: "string" },
          count: { type: "integer" },
          reference_urls: { type: "array", items: { type: "string" } },
        },
      };
    case "video":
      return {
        type: "object",
        required: ["prompt"],
        properties: {
          prompt: { type: "string" },
          aspect_ratio: { type: "string" },
          resolution: { type: "string" },
          duration: { type: "integer" },
          reference_urls: { type: "array", items: { type: "string" } },
        },
      };
    case "text":
      return {
        type: "object",
        required: ["prompt"],
        properties: {
          prompt: { type: "string" },
          system_prompt: { type: "string" },
          temperature: { type: "number" },
          json: { type: "boolean" },
        },
      };
    case "tts":
      return {
        type: "object",
        required: ["text"],
        properties: {
          text: { type: "string" },
          voice: { type: "string" },
          speed: { type: "number" },
        },
      };
    case "link_parse":
      return {
        type: "object",
        required: ["url"],
        properties: { url: { type: "string" } },
      };
    case "vision":
      return {
        type: "object",
        required: ["image_url"],
        properties: {
          image_url: { type: "string" },
          mode: { type: "string", description: "image（默认）/ frame" },
        },
      };
    case "asr":
      return {
        type: "object",
        required: ["file_url"],
        properties: { file_url: { type: "string" } },
      };
  }
}

export const API_METHOD_CATALOG: ApiMethodCatalogItem[] = [
  {
    key: "image_generate",
    name: "图片生成",
    category: "image",
    description: "根据提示词生成图片，可附带参考图、画面比例、分辨率与生成张数。",
    type: "image",
    capability: "image.generate",
    defaultPoints: 8,
    unit: "次",
    sort: 10,
    requestSchema: defaultApiMethodRequestSchema("image"),
    responseSchema: TASK_RESPONSE_SCHEMA,
    content:
      "POST /api/open/ai/tasks，body 传入 req_key=image_generate 与 data.prompt 即可创建图片任务，返回 task_id；随后 GET /api/open/ai/tasks/{task_id} 轮询结果。",
  },
  {
    key: "video_generate",
    name: "视频生成",
    category: "video",
    description: "根据提示词生成视频，支持指定时长、画面比例、分辨率与首帧参考图。",
    type: "video",
    capability: "video.generate",
    defaultPoints: 60,
    unit: "次",
    sort: 20,
    requestSchema: defaultApiMethodRequestSchema("video"),
    responseSchema: TASK_RESPONSE_SCHEMA,
    content:
      "POST /api/open/ai/tasks，body 传入 req_key=video_generate 与 data.prompt 即可创建视频任务，返回 task_id；随后 GET /api/open/ai/tasks/{task_id} 轮询结果。",
  },
  {
    key: "copy_generate",
    name: "文案生成",
    category: "text",
    description: "调用文案模型生成口播、脚本或任意文本，可指定系统提示词、温度与 JSON 输出。",
    type: "text",
    capability: "text.generate",
    defaultPoints: 10,
    unit: "次",
    sort: 30,
    requestSchema: defaultApiMethodRequestSchema("text"),
    responseSchema: SYNC_RESPONSE_SCHEMA,
    content:
      "POST /api/open/ai/tasks，body 传入 req_key=copy_generate 与 data.prompt；同步返回 result.text（文本内容）与扣点信息。",
  },
  {
    key: "link_parse",
    name: "链接解析",
    category: "link_parse",
    description: "解析抖音、快手等平台分享链接，返回视频/图片素材地址、标题、作者与封面。",
    type: "link_parse",
    capability: "link.parse",
    defaultPoints: 5,
    unit: "次",
    sort: 40,
    requestSchema: defaultApiMethodRequestSchema("link_parse"),
    responseSchema: SYNC_RESPONSE_SCHEMA,
    content:
      "POST /api/open/ai/tasks，body 传入 req_key=link_parse 与 data.url；同步返回 result 中的素材地址、标题、作者、封面与图片列表。",
  },
  {
    key: "vision_analyze",
    name: "视觉理解",
    category: "vision",
    description: "调用视觉模型识别图片或视频画面，返回画面描述、文字识别与结构化分析结果。",
    type: "vision",
    capability: "vision.analyze",
    defaultPoints: 10,
    unit: "次",
    sort: 50,
    requestSchema: defaultApiMethodRequestSchema("vision"),
    responseSchema: SYNC_RESPONSE_SCHEMA,
    content:
      "POST /api/open/ai/tasks，body 传入 req_key=vision_analyze 与 data.image_url；同步返回 result.raw（原始文本）与 result.data（解析后的 JSON 对象）。",
  },
  {
    key: "asr_transcribe",
    name: "音频转写",
    category: "asr",
    description: "把音频或视频文件中的语音转写为文字，并返回句子级时间戳。",
    type: "asr",
    capability: "audio.transcribe",
    defaultPoints: 10,
    unit: "次",
    sort: 60,
    requestSchema: defaultApiMethodRequestSchema("asr"),
    responseSchema: SYNC_RESPONSE_SCHEMA,
    content:
      "POST /api/open/ai/tasks，body 传入 req_key=asr_transcribe 与 data.file_url；同步返回 result.text（转写全文）与 result.segments（句子时间戳）。",
  },
  {
    key: "tts_generate",
    name: "语音合成",
    category: "tts",
    description: "把文本合成为配音音频，可指定音色与语速，返回可访问的音频地址。",
    type: "tts",
    capability: "audio.speech",
    defaultPoints: 10,
    unit: "次",
    sort: 70,
    requestSchema: defaultApiMethodRequestSchema("tts"),
    responseSchema: SYNC_RESPONSE_SCHEMA,
    content:
      "POST /api/open/ai/tasks，body 传入 req_key=tts_generate 与 data.text；同步返回 result.audio_url、voice 与 mime。",
  },
];

const CATALOG_MAP = new Map(API_METHOD_CATALOG.map((item) => [item.key, item]));

export function getApiMethodCatalogItem(key: string): ApiMethodCatalogItem | null {
  return CATALOG_MAP.get(key.trim()) ?? null;
}

export function isApiMethodBillingMode(value: unknown): value is ApiMethodBillingMode {
  return (
    typeof value === "string" &&
    (API_METHOD_BILLING_MODES as readonly string[]).includes(value)
  );
}

/** 同步方法（文本/语音/解析/视觉/转写）不支持按秒计费。 */
export function isApiMethodBillingModeAllowed(
  mode: ApiMethodBillingMode,
  methodType: string,
): boolean {
  if (mode === "per_second" && isSyncApiMethodType(methodType)) return false;
  return true;
}

export function isApiMethodType(value: unknown): value is ApiMethodType {
  return (
    typeof value === "string" && (API_METHOD_TYPES as readonly string[]).includes(value)
  );
}
