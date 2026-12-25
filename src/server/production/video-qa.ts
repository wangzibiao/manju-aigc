import {
  VIDEO_QA_CHECK_LABELS,
  buildVideoQaReport,
  type VideoQaReport,
} from "@/lib/video-qa";
import { chatCompletion, optionalScene, parseJsonLoose } from "@/server/ai";
import { sampleShotFrames } from "@/server/production/video-frames";
import { absoluteMediaUrls } from "@/server/storage";

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function buildPrompt(frameIndexes: number[], hasReference: boolean): string {
  const order = frameIndexes.map((index, position) => `图${position + (hasReference ? 2 : 1)}=镜头${index}`);
  return [
    "你是短视频成品质检助手。",
    hasReference
      ? "第一张是商家商品参考图，其余为各镜头截帧，图片顺序如下："
      : "以下为各镜头截帧，图片顺序如下：",
    order.join("；"),
    "逐镜检查：1) 商品是否与参考图一致（款式/颜色/材质/结构/数量）；2) 画面文字与花字是否完整可读，无乱码、错字、缺字、水印遮挡；3) 人物是否有手指畸变、肢体畸形、面部扭曲或换脸痕迹。",
    "没有商品参考图时 consistency 返回 null；镜头没有人物时 person.present 返回 false。只输出 JSON，不要 Markdown：",
    '{"shots":[{"index":1,"consistency":{"passed":true,"score":0-100,"issues":[]},"text":{"passed":true,"issues":[]},"person":{"present":false,"passed":true,"issues":[]},"note":""}],"note":"一句话结论"}',
  ].join("\n");
}

export type VideoQaInspection = {
  report: VideoQaReport;
  missed_shots: number[];
};

/**
 * 视频自动质检：逐镜抽帧后交给视觉模型检查商品一致性、文字与人物异常。
 * 未配置视觉模型或调用失败时检查项记 skipped，整体不通过，需人工复核。
 */
export async function inspectVideoQa(input: {
  userId: number;
  runId?: number | null;
  videoUrl: string;
  shots: { index: number; video_url: string }[];
  referenceUrl: string;
}): Promise<VideoQaInspection> {
  const { frames, missed } = await sampleShotFrames({
    userId: input.userId,
    shots: input.shots,
  });
  if (!frames.length) {
    const report = buildVideoQaReport({
      shots: [],
      vision: null,
      hasReference: Boolean(input.referenceUrl),
      video_url: input.videoUrl,
    });
    report.note = `逐镜截帧失败，无法自动质检${missed.length ? `（镜头 ${missed.join("、")}）` : ""}；${report.note}`.slice(
      0,
      500,
    );
    return { report, missed_shots: missed };
  }

  const hasReference = Boolean(input.referenceUrl);
  let vision: Record<string, unknown> | null = null;
  let visionError = "";
  try {
    const ordered = [
      ...(hasReference ? [input.referenceUrl] : []),
      ...frames.map((frame) => frame.url),
    ];
    const absolute = await absoluteMediaUrls(ordered);
    const content: Record<string, unknown>[] = [
      {
        type: "text",
        text: buildPrompt(
          frames.map((frame) => frame.index),
          hasReference,
        ),
      },
      ...absolute
        .filter((url) => /^https?:\/\//i.test(url))
        .map((url) => ({ type: "image_url", image_url: { url } })),
    ];
    if (content.length < 2) throw new Error("截帧地址不可访问");
    vision = await optionalScene(
      "vision_analyze",
      async (config, report) => {
        const raw = await chatCompletion(
          config,
          [
            {
              role: "system",
              content: "你是短视频成品质检助手，只输出 JSON，不要输出 Markdown。",
            },
            { role: "user", content },
          ],
          { json: true, temperature: 0.1, onUsage: report },
        );
        return recordOf(parseJsonLoose(raw));
      },
      {
        userId: input.userId,
        capability: "vision.analyze",
        runId: input.runId ?? null,
      },
    );
  } catch (cause) {
    visionError = cause instanceof Error ? cause.message.slice(0, 120) : "视觉检查失败";
    vision = null;
  }

  const report = buildVideoQaReport({
    shots: frames.map((frame) => ({ index: frame.index, frame_url: frame.url })),
    vision,
    hasReference,
    video_url: input.videoUrl,
  });
  if (missed.length) {
    report.note = `${report.note}；镜头 ${missed.join("、")} 截帧失败，未检查`.slice(0, 500);
  }
  if (visionError) {
    report.note = `视觉检查失败：${visionError}；${report.note}`.slice(0, 500);
    report.checks = report.checks.map((check) =>
      check.status === "skipped"
        ? {
            ...check,
            note:
              check.id === "person"
                ? check.note
                : `${VIDEO_QA_CHECK_LABELS[check.id]}未完成：${visionError}`,
          }
        : check,
    );
  }
  return { report, missed_shots: missed };
}
