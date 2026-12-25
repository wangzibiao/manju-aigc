export const QA_CHECK_IDS = ["consistency", "text", "spec", "person"] as const;

export type QaCheckId = (typeof QA_CHECK_IDS)[number];

export type QaCheckStatus = "passed" | "warn" | "failed" | "skipped";

export const QA_CHECK_LABELS: Record<QaCheckId, string> = {
  consistency: "商品一致性",
  text: "文字完整",
  spec: "规格尺寸",
  person: "人物异常",
};

export type ImageQaCheck = {
  id: QaCheckId;
  label: string;
  status: QaCheckStatus;
  score: number | null;
  note: string;
};

export type ImageQaWaiver = {
  user_id: number;
  reason: string;
  at: number;
};

export type ImageQaReport = {
  status: "passed" | "failed" | "waived";
  score: number | null;
  checks: ImageQaCheck[];
  note: string;
  checked_at: number;
  waiver?: ImageQaWaiver;
};

export type QaSummaryStatus = "pending" | "passed" | "failed" | "waived";

export type QaSummary = {
  status: QaSummaryStatus;
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  waived: number;
  pending: number;
};

export const QA_STATUS_LABELS: Record<string, string> = {
  pending: "未 QA",
  passed: "QA 通过",
  failed: "QA 未通过",
  waived: "已人工豁免",
};

export const QA_CHECK_STATUS_LABELS: Record<QaCheckStatus, string> = {
  passed: "通过",
  warn: "需复核",
  failed: "不通过",
  skipped: "跳过",
};

export function qaStatusLabel(status: string): string {
  return QA_STATUS_LABELS[status] ?? "未 QA";
}

function clampScore(value: unknown): number | null {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.max(0, Math.min(100, Math.round(number)));
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function issuesOf(raw: Record<string, unknown>): string[] {
  return Array.isArray(raw.issues)
    ? raw.issues
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.trim())
        .slice(0, 5)
    : [];
}

function passedOf(raw: Record<string, unknown>): boolean | null {
  const value = raw.passed ?? raw.ok ?? raw.consistent;
  return typeof value === "boolean" ? value : null;
}

function skippedCheck(id: QaCheckId, note: string): ImageQaCheck {
  return { id, label: QA_CHECK_LABELS[id], status: "skipped", score: null, note };
}

function visionCheck(id: QaCheckId, raw: Record<string, unknown>): ImageQaCheck {
  const score = clampScore(raw.score ?? raw.confidence);
  const issues = issuesOf(raw);
  const passed = passedOf(raw);
  if (passed === null && score === null) {
    return skippedCheck(id, "模型未返回该项结论");
  }
  const ok = passed ?? (score ?? 0) >= 60;
  const note = (typeof raw.note === "string" && raw.note.trim()) || issues.join("；");
  return {
    id,
    label: QA_CHECK_LABELS[id],
    status: ok ? "passed" : "failed",
    score,
    note: note ? note.slice(0, 200) : ok ? "未发现明显问题" : "存在明显问题",
  };
}

/**
 * 视觉检查只覆盖一致性/文字/人物三项；规格由 sharp 本地核对。
 * 未配置视觉模型或缺少参考图时返回 skipped，不伪造通过。
 */
export function visionQaChecks(
  data: Record<string, unknown> | null,
  hasReference: boolean,
): ImageQaCheck[] {
  if (!data) {
    return [
      hasReference
        ? skippedCheck("consistency", "未配置视觉模型，无法比对商品一致性")
        : skippedCheck("consistency", "缺少商品参考图，无法比对一致性"),
      skippedCheck("text", "未配置视觉模型，未检查画面文字"),
      skippedCheck("person", "未配置视觉模型，未检查人物异常"),
    ];
  }

  const consistency = hasReference
    ? visionCheck("consistency", recordOf(data.consistency))
    : skippedCheck("consistency", "缺少商品参考图，无法比对一致性");
  const text = visionCheck("text", recordOf(data.text));

  const personRaw = recordOf(data.person);
  const person =
    personRaw.present === false
      ? skippedCheck("person", "画面未出现人物")
      : visionCheck("person", personRaw);

  return [consistency, text, person];
}

/** 比例偏差容忍 2%，超过 5% 视为规格不符。 */
export function specQaCheck(input: {
  width: number;
  height: number;
  expectedWidth: number;
  expectedHeight: number;
}): ImageQaCheck {
  const { width, height, expectedWidth, expectedHeight } = input;
  const label = QA_CHECK_LABELS.spec;
  if (!width || !height) {
    return { id: "spec", label, status: "failed", score: null, note: "无法读取图片尺寸" };
  }
  if (Math.min(width, height) < 512) {
    return {
      id: "spec",
      label,
      status: "failed",
      score: null,
      note: `分辨率过低：${width}×${height}`,
    };
  }
  const expectedRatio = expectedWidth / expectedHeight;
  const actualRatio = width / height;
  const deviation = Math.abs(actualRatio - expectedRatio) / expectedRatio;
  const note = `${width}×${height}（目标 ${expectedWidth}×${expectedHeight}）`;
  if (deviation <= 0.02) {
    return { id: "spec", label, status: "passed", score: null, note };
  }
  if (deviation <= 0.05) {
    return {
      id: "spec",
      label,
      status: "warn",
      score: null,
      note: `${note}，比例偏差 ${(deviation * 100).toFixed(1)}%`,
    };
  }
  return {
    id: "spec",
    label,
    status: "failed",
    score: null,
    note: `${note}，比例偏差 ${(deviation * 100).toFixed(1)}%，不符合规格`,
  };
}

export function buildQaReport(checks: ImageQaCheck[], modelNote = ""): ImageQaReport {
  const blocking = checks.filter((check) => check.status === "failed" || check.status === "warn");
  const status = blocking.length ? "failed" : "passed";
  const scored = checks
    .map((check) => check.score)
    .filter((score): score is number => typeof score === "number");
  const score = scored.length
    ? Math.round(scored.reduce((sum, value) => sum + value, 0) / scored.length)
    : null;
  const skipped = checks.filter((check) => check.status === "skipped");
  const parts = [
    modelNote,
    status === "passed" ? (skipped.length ? "必需项检查通过" : "四项检查通过") : "",
    ...blocking.map((check) => `${check.label}：${check.note}`),
    status === "passed" && skipped.length
      ? `已跳过 ${skipped.map((check) => check.label).join("、")}`
      : "",
  ].filter(Boolean);
  return {
    status,
    score,
    checks,
    note: parts.join("；").slice(0, 400),
    checked_at: Math.floor(Date.now() / 1000),
  };
}

export function summarizeQa(reports: (ImageQaReport | null | undefined)[]): QaSummary {
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  let waived = 0;
  let pending = 0;
  for (const report of reports) {
    if (!report) {
      pending += 1;
      continue;
    }
    if (report.status === "waived") waived += 1;
    else if (report.status === "passed") passed += 1;
    else failed += 1;
    skipped += report.checks.filter((check) => check.status === "skipped").length;
  }
  const status: QaSummaryStatus =
    failed > 0 ? "failed" : pending > 0 ? "pending" : waived > 0 ? "waived" : "passed";
  return {
    status,
    total: reports.length,
    passed,
    failed,
    skipped,
    waived,
    pending,
  };
}

export function qaIsPassed(report: ImageQaReport | null | undefined): boolean {
  return report?.status === "passed" || report?.status === "waived";
}

export type ProductionDeliverable = {
  id: number;
  type: string;
  title: string;
  status: string;
  qa_status: QaSummaryStatus;
  qa_report: Record<string, unknown>;
  update_time: number;
};
