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
  videoAssetsOf,
  videoPollUrl,
} from "./shared";

function referenceBody(channel: Parameters<ProviderAdapter["buildSubmit"]>[0], urls: string[]) {
  const refs = urls.filter((url) => /^https?:\/\//i.test(url));
  if (!refs.length) return {};
  const field = asText(channel.params.imageParam) || "image";
  const asArray = asText(channel.params.imageArray) === "1";
  if (asArray) return { [field]: refs };
  return { [field]: refs.length === 1 ? refs[0] : refs };
}

export const generic: ProviderAdapter = {
  protocol: "generic",
  supports: ["image.generate", "video.generate"],

  buildSubmit(channel, input): BuiltRequest {
    const url = joinUrl(channel.endpoint, asText(channel.params.submitPath));
    const reference = (input.referenceUrls ?? []).find((item) => /^https?:\/\//i.test(item));

    if (input.capability === "image.generate") {
      const negative = [asText(channel.params.negativePrompt), input.negativePrompt ?? ""]
        .filter(Boolean)
        .join("，");
      return {
        url,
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
    }

    return {
      url,
      headers: headersOf(channel, true, false),
      body: {
        model: channel.model,
        prompt: input.prompt,
        ...(reference ? { image_url: reference } : {}),
        ...(input.aspectRatio ? { aspect_ratio: input.aspectRatio } : {}),
        duration: Number(input.duration) || 5,
        ...(input.resolution ? { resolution: input.resolution } : {}),
      },
    };
  },

  parseSubmit(channel, payload): SubmitOutcome {
    const assets =
      channel.params.mode === "video" ? videoAssetsOf(payload) : imageAssetsOf(payload);
    return submitOutcomeOf(payload, assets, channel.name || "生成", channel.params.stateMap);
  },

  buildPoll(channel, providerTaskId) {
    const url =
      channel.params.mode === "video"
        ? videoPollUrl(channel, providerTaskId)
        : imagePollUrl(channel, providerTaskId);
    return { url, headers: headersOf(channel, false, false) };
  },

  parsePoll(channel, payload): PollOutcome {
    const assets =
      channel.params.mode === "video" ? videoAssetsOf(payload) : imageAssetsOf(payload);
    return pollOutcomeOf(payload, assets, channel.name || "生成", channel.params.stateMap);
  },
};
