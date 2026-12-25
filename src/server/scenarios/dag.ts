import type { ScenarioStepCondition, ScenarioStepLoop } from "./store";

type JsonObject = Record<string, unknown>;

export type ScenarioDagStep = {
  dependsOn: string[];
  when?: ScenarioStepCondition;
  loop?: ScenarioStepLoop;
};

function asObject(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

/**
 * 从 Run 的 manifest 快照恢复场景 DAG。
 * 旧 Run 没有 dependsOn 字段时按数组顺序退回“依赖上一步”的序列语义。
 */
export function parseDagManifest(manifest: unknown): Map<string, ScenarioDagStep> {
  const record = asObject(manifest);
  const rawSteps = Array.isArray(record.steps) ? record.steps : [];
  const graph = new Map<string, ScenarioDagStep>();
  let previousKey = "";
  for (const item of rawSteps) {
    const step = asObject(item);
    const stepKey = String(step.stepKey ?? "").trim();
    if (!stepKey) continue;
    const dependsOn = Array.isArray(step.dependsOn)
      ? step.dependsOn.map((key) => String(key))
      : previousKey
        ? [previousKey]
        : [];
    const when =
      step.when && typeof step.when === "object" && !Array.isArray(step.when)
        ? (step.when as ScenarioStepCondition)
        : undefined;
    const rawLoop = asObject(step.loop);
    const loopMax = Number(rawLoop.max);
    const loop =
      Number.isInteger(loopMax) && loopMax >= 1
        ? {
            max: Math.min(loopMax, 8),
            ...(rawLoop.until && typeof rawLoop.until === "object" && !Array.isArray(rawLoop.until)
              ? { until: rawLoop.until as ScenarioStepCondition }
              : {}),
          }
        : undefined;
    graph.set(stepKey, { dependsOn, when, ...(loop ? { loop } : {}) });
    previousKey = stepKey;
  }
  return graph;
}

export function isStepDone(status: string | undefined): boolean {
  return status === "succeeded" || status === "skipped";
}

export function dependencyReady(
  graph: Map<string, ScenarioDagStep>,
  statusOf: (stepKey: string) => string | undefined,
  stepKey: string,
): boolean {
  const step = graph.get(stepKey);
  if (!step) return true;
  return step.dependsOn.every((dep) => isStepDone(statusOf(dep)));
}

function readPath(root: unknown, parts: string[]): unknown {
  let current: unknown = root;
  for (const part of parts) {
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current)) {
      const index = Number(part);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) return undefined;
      current = current[index];
      continue;
    }
    if (typeof current !== "object") return undefined;
    const record = current as JsonObject;
    if (!Object.prototype.hasOwnProperty.call(record, part)) return undefined;
    current = record[part];
  }
  return current;
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as JsonObject;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function isEmpty(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.keys(value as JsonObject).length === 0;
  return false;
}

export type ConditionContext = {
  steps: Record<string, unknown>;
};

/**
 * 条件未提供比较方式时视为命中；命中则执行，未命中则跳过该步骤。
 */
export function conditionMatched(
  condition: ScenarioStepCondition | undefined,
  context: ConditionContext,
): boolean {
  if (!condition) return true;
  const root = Object.prototype.hasOwnProperty.call(context.steps, condition.step)
    ? context.steps[condition.step]
    : undefined;
  const value =
    condition.path && condition.path.length
      ? readPath(root, condition.path.split(".").map((part) => part.trim()).filter(Boolean))
      : root;
  if (condition.exists !== undefined) return condition.exists ? value !== undefined : value === undefined;
  if (condition.notEmpty !== undefined) return condition.notEmpty ? !isEmpty(value) : isEmpty(value);
  if (Object.prototype.hasOwnProperty.call(condition, "equals")) {
    return stable(value) === stable(condition.equals);
  }
  return true;
}
