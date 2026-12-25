import { MEDIA_UNDERSTANDING_MAX_SHOTS, type MediaUnderstandingResult } from "@/lib/media-understanding";
import {
  chatCompletion,
  optionalScene,
  parseJsonLoose,
  type SceneCallContext,
} from "@/server/ai";

export type InsightContentExtraction = {
  structure: string[];
  style: { palette: string; pace: string; music: string };
  product_transfer: { keep: string[]; replace: string[] };
  risks: string[];
};

export type InsightExtractionResult = {
  content: InsightContentExtraction | null;
  /** 未提炼或提炼不完整时的说明，成功时为空字符串。 */
  note: string;
};

export type InsightExtractionPrompt = { system: string; user: string };

export type InsightExtractionDeps = {
  extract: (
    prompt: InsightExtractionPrompt,
    context: SceneCallContext,
  ) => Promise<{ raw: string; data: Record<string, unknown> | null } | null>;
};

const EXTRACTION_SYSTEM = "你是短视频爆款结构分析师，只输出 JSON，不要输出 Markdown 或解释。";

const EXTRACTION_SCHEMA = `只输出 JSON，字段：
- structure：3-6 条结构段落标签，按出现顺序，例如 ["痛点钩子", "产品露出", "测试", "促单"]
- style：{"palette": "主色调", "pace": "剪辑节奏", "music": "音乐/音效风格"}
- product_transfer：{"keep": ["可沿用的结构/节奏/镜头手法"], "replace": ["需替换的品类/卖点/价格/人物"]}
- risks：文案或画面风险数组（极限词、功效宣称、肖像/版权等），没有则 []

只根据给定分镜与口播提炼；信息不足的字段用空字符串或空数组，不要编造。`;

const defaultDeps: InsightExtractionDeps = {
  async extract(prompt, context) {
    return optionalScene(
      "copy_generate",
      async (config, report) => {
        const raw = await chatCompletion(
          config,
          [
            { role: "system", content: prompt.system },
            { role: "user", content: prompt.user },
          ],
          { json: true, temperature: 0.2, onUsage: report },
        );
        const parsed = parseJsonLoose(raw);
        return {
          raw,
          data:
            parsed && typeof parsed === "object" && !Array.isArray(parsed)
              ? (parsed as Record<string, unknown>)
              : null,
        };
      },
      context,
    );
  },
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function pick(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key];
  }
  return undefined;
}

function clip(value: string, max: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function listOf(value: unknown): string[] {
  let items: unknown[] | null = null;
  if (Array.isArray(value)) {
    items = value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || /^(无|没有|暂无|none|n\/a)$/i.test(trimmed)) return [];
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) items = parsed;
      } catch {
        items = null;
      }
    }
    if (!items) return [trimmed];
  }
  if (!items) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const text = textOf(item);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    result.push(text);
  }
  return result;
}

/** 兼容中英文键名，归一化提炼结果；完全为空时返回 null。 */
export function normalizeInsightExtraction(
  data: Record<string, unknown> | null,
): InsightContentExtraction | null {
  const root = asRecord(data);
  if (!root) return null;
  const source = asRecord(root.result) ?? root;

  const structure = listOf(pick(source, ["structure", "结构", "结构段落"]));
  const styleRecord = asRecord(pick(source, ["style", "风格"])) ?? {};
  const style = {
    palette: textOf(pick(styleRecord, ["palette", "主色调", "色调", "配色"])),
    pace: textOf(pick(styleRecord, ["pace", "节奏", "剪辑节奏"])),
    music: textOf(pick(styleRecord, ["music", "音乐", "配乐", "音效"])),
  };
  const transferRecord =
    asRecord(pick(source, ["product_transfer", "productTransfer", "可替换", "替换项"])) ?? {};
  const keep = listOf(pick(transferRecord, ["keep", "保留", "沿用"]));
  const replace = listOf(pick(transferRecord, ["replace", "替换"]));
  const risks = listOf(pick(source, ["risks", "风险", "风险提示"]));

  const empty =
    !structure.length &&
    !style.palette &&
    !style.pace &&
    !style.music &&
    !keep.length &&
    !replace.length &&
    !risks.length;
  if (empty) return null;

  return { structure, style, product_transfer: { keep, replace }, risks };
}

export function buildInsightExtractionPrompt(
  understanding: MediaUnderstandingResult,
): InsightExtractionPrompt {
  const shots = understanding.shots.slice(0, MEDIA_UNDERSTANDING_MAX_SHOTS).map((shot) => {
    const parts = [`镜头${shot.index} ${shot.start_sec}-${shot.end_sec}s`];
    if (shot.visual?.shot_size) parts.push(`景别:${shot.visual.shot_size}`);
    if (shot.visual?.description) parts.push(`画面:${clip(shot.visual.description, 80)}`);
    if (shot.narration_text) parts.push(`口播:${clip(shot.narration_text, 100)}`);
    if (shot.text_overlay) parts.push(`画面文字:${clip(shot.text_overlay, 60)}`);
    if (shot.visual?.emotion) parts.push(`情绪:${shot.visual.emotion}`);
    if (shot.visual?.product) parts.push(`商品:${shot.visual.product}`);
    return parts.join(" | ");
  });

  const transcript =
    understanding.transcript_text ||
    understanding.transcript.map((segment) => segment.text).join("\n");

  const user = [
    "请提炼这条短视频的爆款结构、风格、可替换项与风险。",
    `时长：${understanding.source.duration_sec}s`,
    "",
    "分镜理解：",
    ...shots,
    "",
    "完整口播：",
    clip(transcript, 2_000) || "（无可用口播）",
    "",
    EXTRACTION_SCHEMA,
  ].join("\n");

  return { system: EXTRACTION_SYSTEM, user };
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : "未知错误";
}

/**
 * 从逐镜理解结果提炼结构/风格/可替换项/风险。
 * 未配置模型、调用失败或结果为空时返回 null 与说明，调用方继续保存草稿，不编造内容。
 */
export async function extractInsightContent(
  understanding: MediaUnderstandingResult,
  options: {
    userId: number;
    runId?: number | null;
    deps?: Partial<InsightExtractionDeps>;
  },
): Promise<InsightExtractionResult> {
  if (understanding.metadata_only) {
    return { content: null, note: "仅元数据，未提炼结构、风格与风险" };
  }
  const hasMaterial = understanding.shots.some(
    (shot) => shot.visual || shot.narration_text || shot.text_overlay,
  );
  if (!hasMaterial) {
    return { content: null, note: "理解结果缺少可用内容，未提炼结构、风格与风险" };
  }

  const extract = options.deps?.extract ?? defaultDeps.extract;
  const prompt = buildInsightExtractionPrompt(understanding);

  let response: { raw: string; data: Record<string, unknown> | null } | null;
  try {
    response = await extract(prompt, {
      userId: options.userId,
      capability: "text.generate",
      runId: options.runId ?? null,
      stepKey: "insight_content_extraction",
    });
  } catch (cause) {
    return {
      content: null,
      note: `结构/风格/风险提炼失败：${errorMessage(cause)}，已保留草稿`,
    };
  }

  if (!response) {
    return { content: null, note: "后台未配置文案模型，结构/风格/风险未提炼，Insight 保持草稿" };
  }

  const content = normalizeInsightExtraction(response.data);
  if (!content) {
    return {
      content: null,
      note: response.data
        ? "提炼结果为空，未生成结构、风格与风险，Insight 保持草稿"
        : "提炼结果不是有效 JSON，已保留草稿",
    };
  }

  const missing: string[] = [];
  if (!content.structure.length) missing.push("结构");
  if (!content.style.palette || !content.style.pace || !content.style.music) missing.push("风格");
  if (!content.product_transfer.keep.length || !content.product_transfer.replace.length) {
    missing.push("可替换项");
  }
  return {
    content,
    note: missing.length ? `提炼结果缺少${missing.join("、")}，Insight 保持草稿` : "",
  };
}
