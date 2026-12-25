export const SHOT_TIMELINE_TOLERANCE_SEC = 0.5;
export const SHOT_TIMELINE_PRECISION_SEC = 0.001;

export type TimedShot = {
  index: number;
  start: number;
  end: number;
};

export type SourceClipRef = {
  index: number;
  kind: "source_video_range";
  url: string;
  start: number;
  end: number;
  duration_sec: number;
  fragment_url: string;
  precision_sec: number;
};

export type ShotTimelineIssue = {
  path: string;
  code: string;
  message: string;
  severity: "error" | "warning";
};

export type ShotTimeline = {
  source_url: string;
  duration_sec: number | null;
  tolerance_sec: number;
  precision_sec: number;
  max_rounding_error_sec: number;
  within_tolerance: boolean;
  shots: SourceClipRef[];
  issues: ShotTimelineIssue[];
};

export type ShotBoundaryError = {
  index: number;
  start_error_sec: number;
  end_error_sec: number;
  within_tolerance: boolean;
};

export type ShotBoundaryComparison = {
  tolerance_sec: number;
  within_tolerance: boolean;
  max_abs_error_sec: number;
  shots: ShotBoundaryError[];
  issues: ShotTimelineIssue[];
};

function roundSeconds(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function formatSeconds(value: number): string {
  return String(roundSeconds(value));
}

/** 生成浏览器可定位到原片时间段的 Media Fragment 地址。 */
export function mediaFragmentUrl(url: string, start: number, end: number): string {
  const base = url.trim().split("#")[0] ?? "";
  return `${base}#t=${formatSeconds(start)},${formatSeconds(end)}`;
}

/**
 * 把分镜时间戳整理成原片片段引用。
 * 分镜边界只保留毫秒精度，不改变镜头顺序，也不从 ASR 时间反推画面边界。
 */
export function buildShotTimeline(
  shots: TimedShot[],
  options: {
    sourceUrl: string;
    duration?: number | null;
    toleranceSec?: number;
  },
): ShotTimeline {
  const tolerance = options.toleranceSec ?? SHOT_TIMELINE_TOLERANCE_SEC;
  const sourceUrl = options.sourceUrl.trim();
  const duration =
    typeof options.duration === "number" && Number.isFinite(options.duration) && options.duration >= 0
      ? roundSeconds(options.duration)
      : null;
  const issues: ShotTimelineIssue[] = [];
  const seen = new Set<number>();
  const clips: SourceClipRef[] = [];
  let previousStart = -Infinity;
  let maxRoundingError = 0;

  if (!sourceUrl) {
    issues.push({
      path: "source.url",
      code: "source.required",
      message: "缺少原片地址，无法生成片段引用",
      severity: "error",
    });
  }

  shots.forEach((shot, position) => {
    const path = `shots[${position}]`;
    if (!Number.isInteger(shot.index) || shot.index < 1) {
      issues.push({
        path: `${path}.index`,
        code: "shots.index",
        message: "index 必须是正整数",
        severity: "error",
      });
    } else if (seen.has(shot.index)) {
      issues.push({
        path: `${path}.index`,
        code: "shots.index_duplicate",
        message: "分镜 index 重复",
        severity: "error",
      });
    } else {
      seen.add(shot.index);
    }

    if (!Number.isFinite(shot.start) || shot.start < 0) {
      issues.push({
        path: `${path}.start`,
        code: "shots.start",
        message: "start 必须是非负数字",
        severity: "error",
      });
    }
    if (!Number.isFinite(shot.end) || shot.end < 0) {
      issues.push({
        path: `${path}.end`,
        code: "shots.end",
        message: "end 必须是非负数字",
        severity: "error",
      });
    }
    if (
      Number.isFinite(shot.start) &&
      Number.isFinite(shot.end) &&
      shot.end <= shot.start
    ) {
      issues.push({
        path: `${path}.end`,
        code: "shots.range",
        message: "end 必须大于 start",
        severity: "error",
      });
    }
    if (Number.isFinite(shot.start) && shot.start < previousStart) {
      issues.push({
        path: `${path}.start`,
        code: "shots.order",
        message: "分镜未按时间升序排列",
        severity: "warning",
      });
    }
    if (Number.isFinite(shot.start)) previousStart = shot.start;

    const start = Number.isFinite(shot.start) ? roundSeconds(shot.start) : 0;
    const end = Number.isFinite(shot.end) ? roundSeconds(shot.end) : start;
    maxRoundingError = Math.max(
      maxRoundingError,
      Math.abs(start - (Number.isFinite(shot.start) ? shot.start : 0)),
      Math.abs(end - (Number.isFinite(shot.end) ? shot.end : start)),
    );

    if (duration !== null && end > duration + SHOT_TIMELINE_PRECISION_SEC) {
      issues.push({
        path: `${path}.end`,
        code: "shots.out_of_source",
        message: "分镜结束时间超出原片时长",
        severity: "error",
      });
    }

    clips.push({
      index: shot.index,
      kind: "source_video_range",
      url: sourceUrl,
      start,
      end,
      duration_sec: roundSeconds(Math.max(0, end - start)),
      fragment_url: sourceUrl ? mediaFragmentUrl(sourceUrl, start, end) : "",
      precision_sec: SHOT_TIMELINE_PRECISION_SEC,
    });
  });

  const hasError = issues.some((item) => item.severity === "error");
  return {
    source_url: sourceUrl,
    duration_sec: duration,
    tolerance_sec: tolerance,
    precision_sec: SHOT_TIMELINE_PRECISION_SEC,
    max_rounding_error_sec: roundSeconds(maxRoundingError),
    within_tolerance: !hasError && maxRoundingError <= tolerance,
    shots: clips,
    issues,
  };
}

/**
 * 与人工标注分镜逐镜比较边界误差，用于 M2-OPS-01 基准验收。
 * 起止任一超过容差即该镜不通过；缺失或多余分镜会写问题清单。
 */
export function compareShotBoundaries(
  reference: TimedShot[],
  candidate: TimedShot[],
  options: { toleranceSec?: number } = {},
): ShotBoundaryComparison {
  const tolerance = options.toleranceSec ?? SHOT_TIMELINE_TOLERANCE_SEC;
  const issues: ShotTimelineIssue[] = [];
  const candidateByIndex = new Map<number, TimedShot>();
  candidate.forEach((shot, position) => {
    if (candidateByIndex.has(shot.index)) {
      issues.push({
        path: `candidate[${position}].index`,
        code: "candidate.index_duplicate",
        message: "候选分镜 index 重复",
        severity: "error",
      });
      return;
    }
    candidateByIndex.set(shot.index, shot);
  });

  const shots: ShotBoundaryError[] = [];
  let maxError = 0;
  for (const shot of reference) {
    const other = candidateByIndex.get(shot.index);
    if (!other) {
      issues.push({
        path: `candidate[${shot.index}]`,
        code: "candidate.missing",
        message: `缺少 index=${shot.index} 的分镜`,
        severity: "error",
      });
      continue;
    }
    candidateByIndex.delete(shot.index);
    const startError = roundSeconds(Math.abs(other.start - shot.start));
    const endError = roundSeconds(Math.abs(other.end - shot.end));
    maxError = Math.max(maxError, startError, endError);
    const within = startError <= tolerance && endError <= tolerance;
    if (!within) {
      issues.push({
        path: `candidate[${shot.index}]`,
        code: "candidate.boundary",
        message: `分镜边界误差超过 ${tolerance}s`,
        severity: "error",
      });
    }
    shots.push({
      index: shot.index,
      start_error_sec: startError,
      end_error_sec: endError,
      within_tolerance: within,
    });
  }

  for (const [index] of candidateByIndex) {
    issues.push({
      path: `candidate[${index}]`,
      code: "candidate.extra",
      message: `多出 index=${index} 的分镜`,
      severity: "warning",
    });
  }

  return {
    tolerance_sec: tolerance,
    within_tolerance:
      !issues.some((item) => item.severity === "error") &&
      shots.length > 0 &&
      shots.every((shot) => shot.within_tolerance),
    max_abs_error_sec: roundSeconds(maxError),
    shots,
    issues,
  };
}
