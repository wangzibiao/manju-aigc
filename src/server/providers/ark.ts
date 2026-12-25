import type { BuiltRequest, PollOutcome, ProviderAdapter, SubmitOutcome } from "./types";
import {
  appendTaskId,
  asText,
  headersOf,
  joinUrl,
  pollOutcomeOf,
  pollUrlOfPath,
  submitOutcomeOf,
  videoAssetsOf,
} from "./shared";

export const ark: ProviderAdapter = {
  protocol: "ark",
  supports: ["video.generate"],

  buildSubmit(channel, input): BuiltRequest {
    if (input.capability !== "video.generate") throw new Error("Ark 渠道不支持该能力");
    const content: Record<string, unknown>[] = [{ type: "text", text: input.prompt }];
    const reference = (input.referenceUrls ?? []).find((item) => /^https?:\/\//i.test(item));
    if (reference) content.push({ type: "image_url", image_url: { url: reference } });
    return {
      url: joinUrl(channel.endpoint, asText(channel.params.submitPath)),
      headers: headersOf(channel, true, false),
      body: {
        model: channel.model,
        content,
        duration: Number(input.duration) || 5,
        ...(input.aspectRatio ? { ratio: input.aspectRatio } : {}),
        ...(input.resolution ? { resolution: input.resolution } : {}),
      },
    };
  },

  parseSubmit(channel, payload): SubmitOutcome {
    return submitOutcomeOf(
      payload,
      videoAssetsOf(payload),
      channel.name || "视频生成",
      channel.params.stateMap,
    );
  },

  buildPoll(channel, providerTaskId) {
    const url = channel.params.pollPath
      ? pollUrlOfPath(channel.endpoint, channel.params.pollPath, providerTaskId)
      : appendTaskId(channel.endpoint, providerTaskId);
    return { url, headers: headersOf(channel, false, false) };
  },

  parsePoll(channel, payload): PollOutcome {
    return pollOutcomeOf(
      payload,
      videoAssetsOf(payload),
      channel.name || "视频生成",
      channel.params.stateMap,
    );
  },
};
