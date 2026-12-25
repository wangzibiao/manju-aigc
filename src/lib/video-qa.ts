export const VIDEO_QA_CHECK_IDS = ["consistency", "text", "person"] as const;

export type VideoQaCheckId = (typeof VIDEO_QA_CHECK_IDS)[number];

export const VIDEO_QA_CHECK_LABELS: Record<VideoQaCheckId, string> = {
  consistency: "商品一致性",
  text: "文字与花字",
  person: "人物异常",
};

export type VideoQaCheckStatus = "passed" | "failed" | "skipped";

export type VideoQaShotCheck = {
  status: VideoQaCheckStatus;
  note: string;
};

export type VideoQaShot = {
  index: number;
  frame_url: string;
  status: VideoQaCheckStatus;
  score: number | null;
  note: string;
  checks: Partial<Record<VideoQaCheckId, VideoQaShotCheck>>;
};

export type VideoQaCheck = {
  id: VideoQaCheckId;
  label: string;
  status: VideoQaCheckStatus;
  note: string;
  failed_shots: number[];
};

export type VideoQaReport = {
  status: "passed" | "failed";
  score: number | null;
  checks: VideoQaCheck[];
  shots: VideoQaShot[];
  note: string;
  checked_at: number;
  video_url: string;
  vision: boolean;
};

export type VideoQaHumanReview = {
  verdict: "pass" | "fail";
  reviewer_id: number;
  at: number;
  note: string;
  failed_shots: number[];
};

export type VideoQaFirstPass = {
  reviewed: number;
  passed: number;
  rate: number | null;
};

export const VIDEO_QA_VERDICT_LABELS: Record<VideoQaHumanReview["verdict"], string> = {
  pass: "人工通过",
  fail: "人工不通过",
};

export const VIDEO_QA_STATUS_LABELS: Record<VideoQaCheckStatus, string> = {
  passed: "通过",
  failed: "不通过",
  skipped: "跳过",
};

export function videoQaStatusLabel(status: string): string {
  return VIDEO_QA_STATUS_LABELS[status as VideoQaCheckStatus] ?? "未检查";
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function issuesOf(raw: Record<string, unknown>): string[] {
  return Array.isArray(raw.issues)
    ? raw.issues
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.trim().slice(0, 80))
        .slice(0, 4)
    : [];
}

function clampScore(value: unknown): number | null {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.max(0, Math.min(100, Math.round(number)));
}

function passedOf(raw: Record<string, unknown>): boolean | null {
  const value = raw.passed ?? raw.ok ?? raw.consistent;
  return typeof value === "boolean" ? value : null;
}

function shotCheckOf(
  id: VideoQaCheckId,
  raw: Record<string, unknown>,
  fallbackNote: string,
): VideoQaShotCheck {
  const passed = passedOf(raw);
  const score = clampScore(raw.score ?? raw.confidence);
  if (passed === null && score === null) {
    return { status: "skipped", note: fallbackNote };
  }
  const ok = passed ?? (score ?? 0) >= 60;
  const issues = issuesOf(raw);
  const note = textOf(raw.note) || issues.join("；");
  return {
    status: ok ? "passed" : "failed",
    note: note.slice(0, 160) || (ok ? "未发现明显问题" : "存在明显问题"),
  };
}

function shotStatus(checks: VideoQaShot["checks"]): VideoQaCheckStatus {
  const values = Object.values(checks).filter(
    (check): check is VideoQaShotCheck => Boolean(check),
  );
  if (values.some((check) => check.status === "failed")) return "failed";
  if (values.some((check) => check.status === "passed")) return "passed";
  return "skipped";
}

function buildShot(
  index: number,
  frameUrl: string,
  raw: Record<string, unknown> | null,
  hasReference: boolean,
): VideoQaShot {
  const checks: VideoQaShot["checks"] = {};
  if (!hasReference) {
    checks.consistency = { status: "skipped", note: "缺少商品参考图" };
  } else if (raw) {
    checks.consistency = shotCheckOf("consistency", recordOf(raw.consistency), "模型未返回一致性结论");
  } else {
    checks.consistency = { status: "skipped", note: "模型未返回该镜结论" };
  }

  checks.text = raw
    ? shotCheckOf("text", recordOf(raw.text), "模型未返回文字结论")
    : { status: "skipped", note: "模型未返回该镜结论" };

  const personRaw = raw ? recordOf(raw.person) : null;
  if (personRaw && personRaw.present === false) {
    checks.person = { status: "skipped", note: "画面未出现人物" };
  } else if (personRaw) {
    checks.person = shotCheckOf("person", personRaw, "模型未返回人物结论");
  } else {
    checks.person = { status: "skipped", note: "模型未返回该镜结论" };
  }

  const scoreValues = [recordOf(raw?.consistency).score, recordOf(raw?.person).score]
    .map(clampScore)
    .filter((score): score is number => typeof score === "number");
  const notes = Object.entries(checks)
    .filter(([, check]) => check.status === "failed")
    .map(([id, check]) => `${VIDEO_QA_CHECK_LABELS[id as VideoQaCheckId]}：${check.note}`);
  return {
    index,
    frame_url: frameUrl,
    status: shotStatus(checks),
    score: scoreValues.length
      ? Math.round(scoreValues.reduce((sum, value) => sum + value, 0) / scoreValues.length)
      : null,
    note: notes.join("；").slice(0, 240),
    checks,
  };
}

function aggregateCheck(
  id: VideoQaCheckId,
  shots: VideoQaShot[],
): VideoQaCheck {
  const label = VIDEO_QA_CHECK_LABELS[id];
  const entries = shots
    .map((shot) => ({ index: shot.index, check: shot.checks[id] }))
    .filter((entry): entry is { index: number; check: VideoQaShotCheck } => Boolean(entry.check));
  const failed = entries.filter((entry) => entry.check.status === "failed");
  const passed = entries.filter((entry) => entry.check.status === "passed");
  const skipped = entries.filter((entry) => entry.check.status === "skipped");
  if (failed.length) {
    return {
      id,
      label,
      status: "failed",
      note: failed
        .map((entry) => `镜头 ${entry.index}：${entry.check.note}`)
        .join("；")
        .slice(0, 300),
      failed_shots: failed.map((entry) => entry.index),
    };
  }
  if (passed.length) {
    return {
      id,
      label,
      status: "passed",
      note:
        skipped.length && id === "person"
          ? `其余 ${skipped.length} 镜未出现人物`
          : "全部镜头未发现问题",
      failed_shots: [],
    };
  }
  if (
    id === "person" &&
    skipped.length &&
    skipped.every((entry) => entry.check.note.includes("未出现人物"))
  ) {
    return {
      id,
      label,
      status: "passed",
      note: "全部镜头未出现人物",
      failed_shots: [],
    };
  }
  return {
    id,
    label,
    status: "skipped",
    note: entries.length ? entries[0]!.check.note : "没有可检查的镜头",
    failed_shots: [],
  };
}

export type VideoQaFrameInput = { index: number; frame_url: string };

/**
 * 逐镜汇总视觉结论。视觉模型缺失或未返回结论时对应检查记 skipped，
 * 商品一致性/文字属于必检项，skipped 会让整体状态保持 failed，不伪造通过。
 */
export function buildVideoQaReport(input: {
  shots: VideoQaFrameInput[];
  vision: Record<string, unknown> | null;
  hasReference: boolean;
  video_url: string;
  now?: number;
}): VideoQaReport {
  const rawShots = Array.isArray(input.vision?.shots)
    ? input.vision!.shots.map(recordOf)
    : [];
  const byIndex = new Map<number, Record<string, unknown>>();
  for (const raw of rawShots) {
    const index = Number(raw.index);
    if (Number.isInteger(index) && index > 0 && !byIndex.has(index)) byIndex.set(index, raw);
  }
  const shots = input.shots.map((shot) =>
    buildShot(shot.index, shot.frame_url, byIndex.get(shot.index) ?? null, input.hasReference),
  );
  const checks = VIDEO_QA_CHECK_IDS.map((id) => aggregateCheck(id, shots));
  const failed = checks.filter((check) => check.status === "failed");
  const blockingSkipped = checks.filter(
    (check) => check.status === "skipped" && check.id !== "person",
  );
  const status = failed.length || blockingSkipped.length ? "failed" : "passed";
  const scoreValues = shots
    .map((shot) => shot.score)
    .filter((score): score is number => typeof score === "number");
  const modelNote = textOf(input.vision?.note).slice(0, 160);
  const parts = [
    modelNote,
    status === "passed" ? "" : "未通过",
    ...failed.map((check) => `${check.label}：${check.note}`),
    !input.vision ? "未配置视觉模型或模型未返回结果，商品一致性/文字/人物未自动检查" : "",
    ...(input.vision
      ? blockingSkipped.map((check) => `${check.label}：${check.note}`)
      : []),
  ].filter(Boolean);
  return {
    status,
    score: scoreValues.length
      ? Math.round(scoreValues.reduce((sum, value) => sum + value, 0) / scoreValues.length)
      : null,
    checks,
    shots,
    note: parts.join("；").slice(0, 500),
    checked_at: input.now ?? Math.floor(Date.now() / 1000),
    video_url: input.video_url,
    vision: Boolean(input.vision),
  };
}

export function parseVideoQaReport(value: unknown): VideoQaReport | null {
  const raw = recordOf(value);
  if (!raw.checks && !raw.shots) return null;
  const checksRaw = Array.isArray(raw.checks) ? raw.checks : [];
  const checks: VideoQaCheck[] = checksRaw
    .map((item) => recordOf(item))
    .filter((item) => VIDEO_QA_CHECK_IDS.includes(textOf(item.id) as VideoQaCheckId))
    .map((item) => ({
      id: textOf(item.id) as VideoQaCheckId,
      label: textOf(item.label) || VIDEO_QA_CHECK_LABELS[textOf(item.id) as VideoQaCheckId],
      status: textOf(item.status) as VideoQaCheckStatus,
      note: textOf(item.note),
      failed_shots: Array.isArray(item.failed_shots)
        ? item.failed_shots.map(Number).filter((index) => Number.isInteger(index) && index > 0)
        : [],
    }));
  const shotsRaw = Array.isArray(raw.shots) ? raw.shots : [];
  const shots: VideoQaShot[] = shotsRaw.map((item) => {
    const shot = recordOf(item);
    const checksRecord = recordOf(shot.checks);
    const shotChecks: VideoQaShot["checks"] = {};
    for (const id of VIDEO_QA_CHECK_IDS) {
      const entry = recordOf(checksRecord[id]);
      if (!entry.status) continue;
      shotChecks[id] = {
        status: textOf(entry.status) as VideoQaCheckStatus,
        note: textOf(entry.note),
      };
    }
    return {
      index: Number(shot.index) || 0,
      frame_url: textOf(shot.frame_url),
      status: (textOf(shot.status) || "skipped") as VideoQaCheckStatus,
      score: clampScore(shot.score),
      note: textOf(shot.note),
      checks: shotChecks,
    };
  });
  return {
    status: raw.status === "passed" ? "passed" : "failed",
    score: clampScore(raw.score),
    checks,
    shots,
    note: textOf(raw.note),
    checked_at: Number(raw.checked_at) || 0,
    video_url: textOf(raw.video_url),
    vision: raw.vision === true,
  };
}

export function parseHumanReview(value: unknown): VideoQaHumanReview | null {
  const raw = recordOf(value);
  if (raw.verdict !== "pass" && raw.verdict !== "fail") return null;
  return {
    verdict: raw.verdict,
    reviewer_id: Number(raw.reviewer_id) || 0,
    at: Number(raw.at) || 0,
    note: textOf(raw.note),
    failed_shots: Array.isArray(raw.failed_shots)
      ? raw.failed_shots
          .map(Number)
          .filter((index, position, list) => Number.isInteger(index) && index > 0 && list.indexOf(index) === position)
      : [],
  };
}

export function withHumanReview(
  report: Record<string, unknown>,
  review: VideoQaHumanReview,
): Record<string, unknown> {
  return {
    ...report,
    human: review,
    first_review: parseHumanReview(report.first_review) ?? review,
  };
}

export function computeFirstPass(reviews: (VideoQaHumanReview | null)[]): VideoQaFirstPass {
  const valid = reviews.filter((review): review is VideoQaHumanReview => Boolean(review));
  const passed = valid.filter((review) => review.verdict === "pass").length;
  return {
    reviewed: valid.length,
    passed,
    rate: valid.length ? Math.round((passed / valid.length) * 1000) / 10 : null,
  };
}

export function videoQaPassed(report: VideoQaReport | null | undefined): boolean {
  return report?.status === "passed";
}
