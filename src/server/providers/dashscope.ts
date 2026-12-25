import type {
  BuiltRequest,
  Channel,
  GenerateInput,
  PollOutcome,
  ProviderAdapter,
  ProviderParams,
  SubmitOutcome,
} from "./types";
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
  videoPixelSize,
  videoPollUrl,
} from "./shared";

const WAN_RATIOS = new Set(["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"]);

function wanResolution(input: Extract<GenerateInput, { capability: "video.generate" }>, params: ProviderParams): string {
  const raw = (asText(input.resolution) || asText(params.resolution)).toLowerCase();
  if (raw.includes("480")) return "480P";
  if (raw.includes("1080")) return "1080P";
  return "720P";
}

function wanRatio(input: Extract<GenerateInput, { capability: "video.generate" }>, params: ProviderParams): string {
  const fromInput = asText(input.aspectRatio);
  if (WAN_RATIOS.has(fromInput)) return fromInput;
  const fromParams = asText(params.ratio);
  if (WAN_RATIOS.has(fromParams)) return fromParams;
  return "adaptive";
}

function wanAudio(params: ProviderParams): boolean {
  const value = params.audio;
  if (value === undefined || value === null || value === "") return true;
  if (typeof value === "string") {
    return !["false", "0", "off", "no"].includes(value.trim().toLowerCase());
  }
  return Boolean(value);
}

function imageModeOf(channel: Channel): "multimodal" | "synthesis" {
  const mode = asText(channel.params.mode);
  if (mode === "multimodal" || mode === "synthesis") return mode;
  return /\/services\/aigc\/multimodal-generation\//i.test(channel.endpoint)
    ? "multimodal"
    : "synthesis";
}

export const dashscope: ProviderAdapter = {
  protocol: "dashscope",
  supports: ["image.generate", "video.generate"],

  buildSubmit(channel, input): BuiltRequest {
    const url = joinUrl(channel.endpoint, asText(channel.params.submitPath));

    if (input.capability === "image.generate") {
      const mode = imageModeOf(channel);
      const refs = (input.referenceUrls ?? []).filter((item) => /^https?:\/\//i.test(item));
      const negative = [asText(channel.params.negativePrompt), input.negativePrompt ?? ""]
        .filter(Boolean)
        .join("，");

      if (mode === "multimodal") {
        const content: Record<string, unknown>[] = refs.map((ref) => ({ image: ref }));
        content.push({
          text: negative ? `${input.prompt}\n画面中避免出现：${negative}。` : input.prompt,
        });
        return {
          url,
          headers: headersOf(channel, true, false),
          body: {
            model: channel.model,
            input: {
              messages: [{ role: "user", content }],
              ...(negative ? { negative_prompt: negative } : {}),
            },
            parameters: {
              n: Math.min(Math.max(Number(input.count) || 1, 1), 4),
              ...(imageSize(channel, input.aspectRatio, input.resolution).includes("*")
                ? { size: imageSize(channel, input.aspectRatio, input.resolution) }
                : {}),
              prompt_extend: true,
              watermark: false,
            },
          },
        };
      }

      return {
        url,
        headers: headersOf(channel, true, true),
        body: {
          model: channel.model,
          input: {
            prompt: input.prompt,
            ...(refs[0] ? { ref_img: refs[0] } : {}),
            ...(negative ? { negative_prompt: negative } : {}),
          },
          parameters: {
            size: imageSize(channel, input.aspectRatio, input.resolution),
            n: Math.min(Math.max(Number(input.count) || 1, 1), 4),
            prompt_extend: true,
            watermark: false,
          },
        },
      };
    }

    const refs = (input.referenceUrls ?? []).filter((item) => /^https?:\/\//i.test(item));
    if (/^wan3(\.|-|$)/i.test(channel.model)) {
      const mediaType =
        asText(channel.params.mediaType) || (refs.length > 1 ? "reference_image" : "first_frame");
      const media = refs.map((url) => ({ type: mediaType, url }));
      const rawDuration = Number(input.duration || channel.params.duration) || 5;
      const duration = Math.min(30, Math.max(2, Math.round(rawDuration)));
      return {
        url,
        headers: headersOf(channel, true, true),
        body: {
          model: channel.model,
          input: {
            prompt: input.prompt,
            ...(media.length ? { media } : {}),
          },
          parameters: {
            resolution: wanResolution(input, channel.params),
            ratio: wanRatio(input, channel.params),
            duration,
            audio: wanAudio(channel.params),
            prompt_extend: true,
            watermark: false,
          },
        },
      };
    }

    const reference = refs[0] ?? "";
    const imageModel = asText(channel.params.imageModel);
    return {
      url,
      headers: headersOf(channel, true, true),
      body: {
        model: reference && imageModel ? imageModel : channel.model,
        input: { prompt: input.prompt, ...(reference ? { img_url: reference } : {}) },
        parameters: {
          size: videoPixelSize(input.aspectRatio, input.resolution),
          duration: Number(input.duration) || 5,
          prompt_extend: true,
        },
      },
    };
  },

  parseSubmit(channel, payload): SubmitOutcome {
    const assets =
      channel.params.mode === "video" ? videoAssetsOf(payload) : imageAssetsOf(payload);
    return submitOutcomeOf(payload, assets, channel.name || "图片生成", channel.params.stateMap);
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
