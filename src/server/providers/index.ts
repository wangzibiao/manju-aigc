import { AiError, requestJson, type SceneConfig } from "@/server/ai";
import { ark } from "./ark";
import { dashscope } from "./dashscope";
import { generic } from "./generic";
import { openaiImages } from "./openai-images";
import { channelOf } from "./shared";
import type { Capability, Channel, ErrorKind, GenerateInput, PollOutcome, SubmitOutcome } from "./types";

const registry = new Map(
  [dashscope, ark, openaiImages, generic].map((adapter) => [adapter.protocol, adapter]),
);

export function resolveAdapter(protocol: string) {
  return registry.get(protocol) ?? generic;
}

/** 存量配置兼容：没填 protocol 时按端点形态推断，规则与旧 familyOf 一致。 */
export function inferProtocol(endpoint: string, capability: Capability): string {
  if (capability === "image.generate") {
    return /\/services\/aigc\//i.test(endpoint) ? "dashscope" : "openai-images";
  }
  if (/video-synthesis|\/services\/aigc\//i.test(endpoint)) return "dashscope";
  if (/\/contents\/generations\/tasks/i.test(endpoint)) return "ark";
  return "generic";
}

export function channelFromConfig(config: SceneConfig, capability: Capability): Channel {
  const protocol = config.protocol?.trim() || inferProtocol(config.endpoint, capability);
  const channel = channelOf(config, protocol);
  if (capability === "video.generate") {
    channel.params.mode = "video";
  } else if (protocol === "dashscope" && !channel.params.mode) {
    channel.params.mode = /\/services\/aigc\/multimodal-generation\//i.test(channel.endpoint)
      ? "multimodal"
      : "synthesis";
  }
  return channel;
}

export function classifyAiError(cause: unknown): ErrorKind {
  if (!(cause instanceof AiError)) return "network";
  if (cause.kind) return cause.kind;
  if (cause.status === 401 || cause.status === 403) return "auth";
  if (cause.status === 429) return "rate_limit";
  if (cause.status >= 500) return "upstream";
  return "config";
}

function labelOf(channel: Channel): string {
  return channel.name || (channel.params.mode === "video" ? "视频生成" : "图片生成");
}

export async function submitGenerate(
  channel: Channel,
  input: GenerateInput,
): Promise<SubmitOutcome> {
  const adapter = resolveAdapter(channel.protocol);
  const request = adapter.buildSubmit(channel, input);
  const payload = await requestJson(
    request.url,
    { method: "POST", headers: request.headers, body: JSON.stringify(request.body) },
    channel.submitTimeoutMs,
    labelOf(channel),
  );
  return adapter.parseSubmit(channel, payload, 200);
}

export async function pollGenerate(channel: Channel, providerTaskId: string): Promise<PollOutcome> {
  const adapter = resolveAdapter(channel.protocol);
  const request = adapter.buildPoll(channel, providerTaskId);
  const payload = await requestJson(
    request.url,
    { method: channel.params.pollMethod || "GET", headers: request.headers },
    channel.pollTimeoutMs,
    `${labelOf(channel)}查询`,
  );
  return adapter.parsePoll(channel, payload, 200);
}

export type { Capability, Channel, GenerateInput, PollOutcome, SubmitOutcome } from "./types";
export type { ErrorKind } from "./types";
