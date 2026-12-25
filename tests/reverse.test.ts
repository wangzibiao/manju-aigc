import { describe, expect, it } from "vitest";

import { audioExtractResult, buildReverseResult } from "@/server/creations";

const MARKETING_KEYS = ["核心主题", "关键卖点", "分镜脚本", "镜头语言", "风格建议"];

describe("音频转文案结果", () => {
  it("只输出转写文本与字数，不带概述卖点等营销字段", () => {
    const result = audioExtractResult({
      label: "音频转文案",
      source: "上传文件：demo.mp3",
      transcript: " 第一句 \n\n第二句\n",
      duration: 12.4,
    });

    expect(result.prompt).toBe("第一句\n第二句");
    expect(result.negativePrompt).toBe("");
    expect(result.analysis).toMatchObject({
      字数: 6,
      时长: "12 秒",
    });
    for (const key of MARKETING_KEYS) expect(result.analysis).not.toHaveProperty(key);
    expect(result.analysis).not.toHaveProperty("音频转写");
  });

  it("未拿到转写时占位结果也只有音频转写", () => {
    const result = buildReverseResult({
      operation: "audio_extract",
      mediaType: "audio",
      sourceFile: "demo.mp3",
    });

    expect(result.analysis).toHaveProperty("音频转写");
    expect(result.negativePrompt).toBe("");
    for (const key of MARKETING_KEYS) expect(result.analysis).not.toHaveProperty(key);
  });
});
