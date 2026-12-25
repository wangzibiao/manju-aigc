export type Capability = "image.generate" | "video.generate";

export type AiAsset = { url: string; mime: string; file_name: string };

export type GenerateInput =
  | {
      capability: "image.generate";
      prompt: string;
      negativePrompt?: string;
      aspectRatio?: string;
      resolution?: string;
      count?: number;
      referenceUrls?: string[];
    }
  | {
      capability: "video.generate";
      prompt: string;
      aspectRatio?: string;
      resolution?: string;
      duration?: number;
      referenceUrls?: string[];
    };

export type ErrorKind =
  | "config"
  | "auth"
  | "rate_limit"
  | "network"
  | "upstream"
  | "timeout"
  | "invalid_response";

export type ProviderParams = {
  /** 提交/轮询地址覆盖，支持 {id} 占位 */
  submitPath?: string;
  pollPath?: string;
  pollMethod?: string;
  auth?: "bearer" | "x-api-key" | "none";
  asyncHeader?: string;
  pollIntervalMs?: number;
  deadlineMs?: number;
  /** dashscope 图片接口形态：multimodal | synthesis */
  mode?: string;
  imageParam?: string;
  imageArray?: string;
  size?: string;
  imageModel?: string;
  negativePrompt?: string;
  /** wan3 视频参数：分辨率 480P/720P/1080P、画幅、是否带音频 */
  resolution?: string;
  ratio?: string;
  audio?: boolean | string | number;
  duration?: number | string;
  /** wan3 参考图类型：first_frame | last_frame | reference_image */
  mediaType?: string;
  queryUrl?: string;
  /** 自定义状态归一（如 {"SUCCEEDED":"succeeded"}），缺省用内置别名表 */
  stateMap?: Record<string, string>;
};

export type Channel = {
  id: number;
  name: string;
  provider: string;
  model: string;
  protocol: string;
  endpoint: string;
  apiKey: string;
  submitTimeoutMs: number;
  pollTimeoutMs: number;
  params: ProviderParams;
};

export type SubmitOutcome =
  | {
      status: "succeeded";
      providerTaskId: "";
      progress: 100;
      assets: AiAsset[];
      message: string;
    }
  | {
      status: "running";
      providerTaskId: string;
      progress: number;
      assets: AiAsset[];
      message: string;
    };

export type PollOutcome =
  | { status: "running"; progress: number; message: string }
  | { status: "succeeded"; progress: 100; assets: AiAsset[]; message: string }
  | {
      status: "failed";
      error: string;
      errorKind: Exclude<ErrorKind, "">;
      retryable: boolean;
    };

export type BuiltRequest = {
  url: string;
  headers: Record<string, string>;
  body: unknown;
};

export interface ProviderAdapter {
  protocol: string;
  supports: Capability[];
  buildSubmit(channel: Channel, input: GenerateInput): BuiltRequest;
  parseSubmit(channel: Channel, payload: Record<string, unknown>, httpStatus: number): SubmitOutcome;
  buildPoll(channel: Channel, providerTaskId: string): { url: string; headers: Record<string, string> };
  parsePoll(
    channel: Channel,
    payload: Record<string, unknown>,
    httpStatus: number,
  ): PollOutcome;
}
