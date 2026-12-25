import type { BuiltRequest, PollOutcome, ProviderAdapter, SubmitOutcome } from "./types";
import {
  asText,
  headersOf,
  imageAssetsOf,
  imagePollUrl,
  imageSize,
  joinUrl,
  pollOutcomeOf,
  submitOutcomeOf,
} from "./shared";

function referenceBody(channel: Parameters<ProviderAdapter["buildSubmit"]>[0], urls: string[]) {
  const refs = urls.filter((url) => /^https?:\/\//i.test(url));
  if (!refs.length) return {};
  const field = asText(channel.params.imageParam) || "image";
  const asArray = asText(channel.params.imageArray) === "1";
  if (asArray) return { [field]: refs };
  return { [field]: refs.length === 1 ? refs[0] : refs };
}

export const openaiImages: ProviderAdapter = {
  protocol: "openai-images",
  supports: ["image.generate"],

  buildSubmit(channel, input): BuiltRequest {
    if (input.capability !== "image.generate") throw new Error("该渠道不支持视频生成");
    const negative = [asText(channel.params.negativePrompt), input.negativePrompt ?? ""]
      .filter(Boolean)
      .join("，");
    return {
      url: joinUrl(channel.endpoint, asText(channel.params.submitPath)),
      headers: headersOf(channel, true, false),
      body: {
        model: channel.model,
        prompt: input.prompt,
        n: Math.min(Math.max(Number(input.count) || 1, 1), 4),
        size: imageSize(channel, input.aspectRatio, input.resolution),
        ...referenceBody(channel, input.referenceUrls ?? []),
        ...(negative ? { negative_prompt: negative } : {}),
      },
    };
  },

  parseSubmit(channel, payload): SubmitOutcome {
    return submitOutcomeOf(
      payload,
      imageAssetsOf(payload),
      channel.name || "图片生成",
      channel.params.stateMap,
    );
  },

  buildPoll(channel, providerTaskId) {
    return { url: imagePollUrl(channel, providerTaskId), headers: headersOf(channel, false, false) };
  },

  parsePoll(channel, payload): PollOutcome {
    return pollOutcomeOf(
      payload,
      imageAssetsOf(payload),
      channel.name || "图片生成",
      channel.params.stateMap,
    );
  },
};
