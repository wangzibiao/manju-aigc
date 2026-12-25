import type { MediaUnderstandingResult } from "@/lib/media-understanding";
import type { ShotTimeline } from "@/lib/shot-timeline";

export const VIRAL_INSIGHT_SCHEMA_VERSION = "viral_insight_v1";

export type ViralInsightType = "source_video";

export type ViralInsightRights = "reference_only" | "authorized" | "unknown";

export type ViralInsightSource = {
  platform: string;
  duration: number | null;
  url: string;
  rights: ViralInsightRights;
};

export type ViralInsightTranscriptSegment = {
  start: number;
  end: number;
  text: string;
};

export type ViralInsightShot = {
  index: number;
  start: number;
  end: number;
  shot_size: string;
  visual: string;
  text_overlay: string;
  role: string;
  emotion: string;
};

export type ViralInsightStyle = {
  palette: string;
  pace: string;
  music: string;
};

export type ViralProductTransfer = {
  keep: string[];
  replace: string[];
};

export type ViralInsightV1 = {
  type: ViralInsightType;
  source: ViralInsightSource;
  transcript: ViralInsightTranscriptSegment[];
  shots: ViralInsightShot[];
  structure: string[];
  style: ViralInsightStyle;
  product_transfer: ViralProductTransfer;
  risks: string[];
};

export type ViralInsightEvidenceShot = {
  index: number;
  start: number;
  end: number;
  keyframe_url: string | null;
  keyframe_time_sec: number | null;
  sources: { asr: string; vision: string; ocr: string };
  status: string;
  errors: string[];
  ocr_blocks: { text: string; position?: string }[];
};

export type ViralInsightEvidence = {
  source_url: string;
  understood_at: string;
  transcript_status: string;
  transcript_timestamped: boolean;
  coverage: { shots: number; processed: number; ok: number; degraded: number; failed: number };
  metadata_only?: boolean;
  shots: ViralInsightEvidenceShot[];
  timeline: ShotTimeline;
  notes: string[];
};

export type InsightIssueSeverity = "error" | "warning";

export type InsightIssue = {
  path: string;
  code: string;
  message: string;
  severity: InsightIssueSeverity;
};

export type ViralInsightReadiness = "invalid" | "draft" | "ready";

export type ViralInsightValidation = {
  readiness: ViralInsightReadiness;
  valid: boolean;
  ready: boolean;
  value: ViralInsightV1 | null;
  issues: InsightIssue[];
  errors: InsightIssue[];
  warnings: InsightIssue[];
};

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asStringList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean);
}

function issue(
  severity: InsightIssueSeverity,
  path: string,
  code: string,
  message: string,
): InsightIssue {
  return { severity, path, code, message };
}

function emptyInsight(): ViralInsightV1 {
  return {
    type: "source_video",
    source: { platform: "", duration: null, url: "", rights: "unknown" },
    transcript: [],
    shots: [],
    structure: [],
    style: { palette: "", pace: "", music: "" },
    product_transfer: { keep: [], replace: [] },
    risks: [],
  };
}

function normalizeRights(value: unknown): ViralInsightRights {
  const text = asString(value);
  return text === "reference_only" || text === "authorized" || text === "unknown"
    ? text
    : "unknown";
}

function normalizeTranscript(
  input: unknown,
  issues: InsightIssue[],
): ViralInsightTranscriptSegment[] {
  if (!Array.isArray(input)) {
    issues.push(issue("error", "transcript", "transcript.required", "transcript 必须是数组"));
    return [];
  }

  const segments: ViralInsightTranscriptSegment[] = [];
  let previousStart = -Infinity;
  input.forEach((item, index) => {
    const path = `transcript[${index}]`;
    const record = asRecord(item);
    if (!record) {
      issues.push(issue("error", path, "transcript.segment", "转写片段必须是对象"));
      return;
    }
    const start = asNumber(record.start);
    const end = asNumber(record.end);
    const text = asString(record.text);
    if (start === null || start < 0) {
      issues.push(issue("error", `${path}.start`, "transcript.start", "start 必须是非负数字"));
    }
    if (end === null || end < 0) {
      issues.push(issue("error", `${path}.end`, "transcript.end", "end 必须是非负数字"));
    }
    if (start !== null && end !== null && end < start) {
      issues.push(issue("error", `${path}.end`, "transcript.range", "end 不能小于 start"));
    }
    if (!text) {
      issues.push(issue("warning", `${path}.text`, "transcript.empty_text", "转写片段文本为空"));
    }
    if (start !== null && start < previousStart) {
      issues.push(issue("warning", `${path}.start`, "transcript.order", "转写片段未按时间升序排列"));
    }
    if (start !== null) previousStart = start;
    segments.push({ start: start ?? 0, end: end ?? start ?? 0, text });
  });
  return segments;
}

function normalizeShots(input: unknown, issues: InsightIssue[]): ViralInsightShot[] {
  if (!Array.isArray(input)) {
    issues.push(issue("error", "shots", "shots.required", "shots 必须是数组"));
    return [];
  }
  if (!input.length) {
    issues.push(issue("error", "shots", "shots.empty", "至少需要一个分镜，下游 Recipe 才能重制"));
  }

  const seen = new Set<number>();
  const shots: ViralInsightShot[] = [];
  let previousStart = -Infinity;
  input.forEach((item, index) => {
    const path = `shots[${index}]`;
    const record = asRecord(item);
    if (!record) {
      issues.push(issue("error", path, "shots.shot", "分镜必须是对象"));
      return;
    }
    const shotIndex = asNumber(record.index);
    if (shotIndex === null || !Number.isInteger(shotIndex) || shotIndex < 1) {
      issues.push(issue("error", `${path}.index`, "shots.index", "index 必须是正整数"));
    } else if (seen.has(shotIndex)) {
      issues.push(issue("error", `${path}.index`, "shots.index_duplicate", "分镜 index 重复"));
    } else {
      seen.add(shotIndex);
    }

    const start = asNumber(record.start);
    const end = asNumber(record.end);
    if (start === null || start < 0) {
      issues.push(issue("error", `${path}.start`, "shots.start", "start 必须是非负数字"));
    }
    if (end === null || end < 0) {
      issues.push(issue("error", `${path}.end`, "shots.end", "end 必须是非负数字"));
    }
    if (start !== null && end !== null && end <= start) {
      issues.push(issue("error", `${path}.end`, "shots.range", "end 必须大于 start"));
    }
    if (start !== null && start < previousStart) {
      issues.push(issue("warning", `${path}.start`, "shots.order", "分镜未按时间升序排列"));
    }
    if (start !== null) previousStart = start;

    const shot: ViralInsightShot = {
      index: shotIndex ?? index + 1,
      start: start ?? 0,
      end: end ?? start ?? 0,
      shot_size: asString(record.shot_size),
      visual: asString(record.visual),
      text_overlay: asString(record.text_overlay),
      role: asString(record.role),
      emotion: asString(record.emotion),
    };
    if (!shot.visual) {
      issues.push(issue("warning", `${path}.visual`, "shots.visual_empty", "分镜缺少画面描述"));
    }
    shots.push(shot);
  });
  return shots;
}

function normalizeStyle(input: unknown, issues: InsightIssue[]): ViralInsightStyle {
  const record = asRecord(input);
  if (!record) {
    issues.push(issue("error", "style", "style.required", "style 必须是对象"));
    return { palette: "", pace: "", music: "" };
  }
  const style = {
    palette: asString(record.palette),
    pace: asString(record.pace),
    music: asString(record.music),
  };
  for (const key of ["palette", "pace", "music"] as const) {
    if (!style[key]) {
      issues.push(issue("warning", `style.${key}`, "style.empty", `style.${key} 为空`));
    }
  }
  return style;
}

function normalizeProductTransfer(input: unknown, issues: InsightIssue[]): ViralProductTransfer {
  const record = asRecord(input);
  if (!record) {
    issues.push(
      issue("error", "product_transfer", "product_transfer.required", "product_transfer 必须是对象"),
    );
    return { keep: [], replace: [] };
  }
  const keep = asStringList(record.keep);
  const replace = asStringList(record.replace);
  if (!keep) {
    issues.push(
      issue("error", "product_transfer.keep", "product_transfer.keep", "keep 必须是字符串数组"),
    );
  }
  if (!replace) {
    issues.push(
      issue(
        "error",
        "product_transfer.replace",
        "product_transfer.replace",
        "replace 必须是字符串数组",
      ),
    );
  }
  if (!keep?.length) {
    issues.push(
      issue("warning", "product_transfer.keep", "product_transfer.keep_empty", "未标注可保留项"),
    );
  }
  if (!replace?.length) {
    issues.push(
      issue(
        "warning",
        "product_transfer.replace",
        "product_transfer.replace_empty",
        "未标注可替换项",
      ),
    );
  }
  return { keep: keep ?? [], replace: replace ?? [] };
}

/**
 * 校验并归一化 viral_insight_v1。
 * 结构错误会让结果不可落库；五块内容不完整时状态为 draft，仍可保存后补充。
 */
export function validateViralInsight(input: unknown): ViralInsightValidation {
  const issues: InsightIssue[] = [];
  const root = asRecord(input);

  if (!root) {
    issues.push(issue("error", "", "root.required", "Insight 必须是 JSON 对象"));
    return buildValidation(emptyInsight(), issues);
  }

  const type = asString(root.type);
  if (type !== "source_video") {
    issues.push(
      issue("error", "type", "type.invalid", "type 目前仅支持 source_video"),
    );
  }

  const sourceRecord = asRecord(root.source);
  const source: ViralInsightSource = {
    platform: "",
    duration: null,
    url: "",
    rights: "unknown",
  };
  if (!sourceRecord) {
    issues.push(issue("error", "source", "source.required", "source 必须是对象"));
  } else {
    source.platform = asString(sourceRecord.platform);
    source.duration = asNumber(sourceRecord.duration);
    source.url = asString(sourceRecord.url);
    source.rights = normalizeRights(sourceRecord.rights);
    if (!source.platform) {
      issues.push(issue("warning", "source.platform", "source.platform_empty", "来源平台为空"));
    }
    if (!source.url) {
      issues.push(issue("error", "source.url", "source.url_required", "来源链接不能为空"));
    }
    if (source.duration === null) {
      issues.push(
        issue("warning", "source.duration", "source.duration_missing", "来源时长缺失或非法"),
      );
    } else if (source.duration < 0) {
      issues.push(issue("error", "source.duration", "source.duration", "来源时长不能为负"));
    }
    if (source.rights === "unknown") {
      issues.push(
        issue("warning", "source.rights", "source.rights_unknown", "版权状态未知，默认按参考素材处理"),
      );
    }
  }

  const transcript = normalizeTranscript(root.transcript, issues);
  const shots = normalizeShots(root.shots, issues);

  const structure = asStringList(root.structure);
  if (!structure) {
    issues.push(issue("error", "structure", "structure.required", "structure 必须是字符串数组"));
  } else if (!structure.length) {
    issues.push(issue("warning", "structure", "structure.empty", "结构块为空"));
  }

  const style = normalizeStyle(root.style, issues);
  const productTransfer = normalizeProductTransfer(root.product_transfer, issues);

  const risks = asStringList(root.risks);
  if (!risks) {
    issues.push(issue("error", "risks", "risks.required", "risks 必须是字符串数组"));
  }

  const value: ViralInsightV1 = {
    type: "source_video",
    source,
    transcript,
    shots,
    structure: structure ?? [],
    style,
    product_transfer: productTransfer,
    risks: risks ?? [],
  };
  return buildValidation(value, issues);
}

function buildValidation(value: ViralInsightV1, issues: InsightIssue[]): ViralInsightValidation {
  const errors = issues.filter((item) => item.severity === "error");
  const warnings = issues.filter((item) => item.severity === "warning");
  const valid = errors.length === 0;
  const ready =
    valid &&
    value.shots.length > 0 &&
    value.structure.length > 0 &&
    Boolean(value.style.palette && value.style.pace && value.style.music) &&
    value.product_transfer.keep.length > 0 &&
    value.product_transfer.replace.length > 0;
  return {
    readiness: !valid ? "invalid" : ready ? "ready" : "draft",
    valid,
    ready,
    value: valid ? value : null,
    issues,
    errors,
    warnings,
  };
}

/** 将 M2-BE-02 的理解结果映射为 v1 契约；未知的结构/风格/风险留给后续提炼覆盖。 */
export function buildViralInsightFromUnderstanding(
  understanding: MediaUnderstandingResult,
  options: {
    platform?: string;
    rights?: ViralInsightRights;
    overrides?: Partial<
      Pick<ViralInsightV1, "structure" | "style" | "product_transfer" | "risks">
    >;
  } = {},
): ViralInsightV1 {
  const base: ViralInsightV1 = {
    type: "source_video",
    source: {
      platform: options.platform?.trim() ?? "",
      duration: Number.isFinite(understanding.source.duration_sec)
        ? understanding.source.duration_sec
        : null,
      url: understanding.source.url,
      rights: options.rights ?? "reference_only",
    },
    transcript: understanding.transcript
      .map((segment) => ({
        start: segment.start_sec,
        end: segment.end_sec,
        text: segment.text,
      }))
      .filter((segment) => segment.text),
    shots: understanding.shots.map((shot) => ({
      index: shot.index,
      start: shot.start_sec,
      end: shot.end_sec,
      shot_size: shot.visual?.shot_size ?? "",
      visual: shot.visual?.description ?? "",
      text_overlay: shot.text_overlay,
      role: "",
      emotion: shot.visual?.emotion ?? "",
    })),
    structure: [],
    style: { palette: "", pace: "", music: "" },
    product_transfer: { keep: [], replace: [] },
    risks: [],
  };

  return {
    ...base,
    structure: options.overrides?.structure ?? base.structure,
    style: { ...base.style, ...(options.overrides?.style ?? {}) },
    product_transfer: {
      keep: options.overrides?.product_transfer?.keep ?? base.product_transfer.keep,
      replace: options.overrides?.product_transfer?.replace ?? base.product_transfer.replace,
    },
    risks: options.overrides?.risks ?? base.risks,
  };
}
